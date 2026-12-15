import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { constants, setPriority } from "node:os";
import { pathToFileURL } from "node:url";
import { annualizedSharpe, calculateDsr } from "../desk/assets/engine/dsr.js";
import { checkTrials } from "../desk/assets/engine/gates.js";
import { TRIALGATE_COMMIT, REFERENCE_VECTORS_SHA256 } from "../desk/assets/engine/version.js";

const searches = 1_000;
const periodDeviation = 0.01;
const periodsPerYear = 252;
const declaredBps = 5;
const dailyCost = 0.00005;
const alpha = 0.05;
const z95 = 1.959963984540054;
const worlds = [
  { id: "W1", tries: 20, days: 1_000, correlation: 0, realSharpe: 0 },
  { id: "W2", tries: 100, days: 1_000, correlation: 0, realSharpe: 0 },
  { id: "W3", tries: 20, days: 1_000, correlation: 0.8, realSharpe: 0 },
  { id: "W4", tries: 20, days: 1_000, correlation: 0, realSharpe: 2 },
  { id: "W5", tries: 20, days: 2_000, correlation: 0, realSharpe: 2 },
  { id: "W6", tries: 20, days: 1_000, correlation: 0, realSharpe: 3 },
];

const design = {
  generator: "Mulberry32, Box-Muller with cached paired draw",
  seeds: { from: 1, through: searches, restart_for_each_world: true },
  return_model: "Gaussian daily net returns. Noise has mean zero after cost. The real try is column 1 and its Sharpe is net of cost. Gross returns equal net returns plus charged cost.",
  correlation_model: "One independent Gaussian factor per day with weight sqrt(correlation), plus independent noise for each try with weight sqrt(1-correlation).",
  standard_deviation_per_day: periodDeviation,
  periods_per_year: periodsPerYear,
  declared_basis_points_per_try: declaredBps,
  pick_cost_per_day: dailyCost,
  selection: "Pick the highest sample annualized Sharpe. Resolve ties by column order.",
  rules: {
    R1: "Sample annualized Sharpe >= 1",
    R2: "Deflated Sharpe ratio >= 0.95 with effective_trials = 1",
    R3: "Full checkTrials verdict with the declared costs and the true number of tries using default gates",
  },
  calibration: { tries: 1, days: 1000, pick: 1, expected_R2_rate: alpha, stop_if_outside_Wilson_95: true },
  per_search_fields: ["seed", "pick", "annual_sharpe", "single_try_dsr", "pbo", "counted_dsr", "cost_stress_dsr", "R1", "R2", "R3"],
};

function gaussian(seed) {
  function uniform() {
    seed = (seed + 0x6D2B79F5) >>> 0;
    let y = Math.imul(seed ^ (seed >>> 15), seed | 1);
    y ^= y + Math.imul(y ^ (y >>> 7), y | 61);
    return (((y ^ (y >>> 14)) >>> 0) + 0.5) / 2 ** 32;
  }
  let spare;
  return () => {
    if (spare !== undefined) {
      const draw = spare;
      spare = undefined;
      return draw;
    }
    const radius = Math.sqrt(-2 * Math.log(uniform()));
    const angle = 2 * Math.PI * uniform();
    spare = radius * Math.sin(angle);
    return radius * Math.cos(angle);
  };
}

function search(seed, { tries, days, correlation, realSharpe }) {
  const normal = gaussian(seed);
  const commonWeight = Math.sqrt(correlation);
  const ownWeight = Math.sqrt(1 - correlation);
  const realMean = realSharpe * periodDeviation / Math.sqrt(periodsPerYear);
  const series = Array.from({ length: tries }, () => new Array(days));
  const matrix = Array.from({ length: days }, (_, day) => {
    const common = correlation ? commonWeight * normal() : 0;
    return Array.from({ length: tries }, (_, column) => {
      const net = periodDeviation * (common + ownWeight * normal()) + (column === 0 ? realMean : 0);
      series[column][day] = net;
      return net;
    });
  });
  const sharpes = series.map(returns => annualizedSharpe(returns, periodsPerYear));
  const pick = sharpes.indexOf(Math.max(...sharpes));
  const sharpe = sharpes[pick];
  const dsr = calculateDsr(series[pick], {
    trial_sharpes: [sharpe], periods_per_year: periodsPerYear, effective_trials: 1, autocorrelation: "ignore",
  }).deflated_sharpe_ratio;
  const r2 = Number(dsr >= 1 - alpha);
  if (tries === 1) return r2;

  const result = checkTrials({
    matrix, candidate_trial_id: pick + 1, periods_per_year: periodsPerYear,
    effective_trials: tries, cost_assumptions: Array(tries).fill({ basis_points: declaredBps }),
    candidate_period_costs: Array(days).fill(dailyCost),
  });
  if (!result.ok) throw new Error(`Search ${seed} refused ${result.field}: ${result.reason}`);
  return [seed, pick + 1, sharpe, dsr, result.pbo.pbo, result.dsr.deflated_sharpe_ratio,
    result.checks.find(check => check.gate === "cost stress (gate 9)").observed,
    Number(sharpe >= 1), r2, Number(result.passed)];
}

function estimate(kept, n) {
  const p = kept / n;
  const denominator = 1 + z95 ** 2 / n;
  const center = (p + z95 ** 2 / (2 * n)) / denominator;
  const radius = z95 * Math.sqrt((p * (1 - p) + z95 ** 2 / (4 * n)) / n) / denominator;
  return { kept, n, wilson95: [kept === 0 ? 0 : center - radius, kept === n ? 1 : center + radius] };
}

export function assertCalibration(kept, n) {
  const result = estimate(kept, n);
  const [low, high] = result.wilson95;
  if (alpha < low || alpha > high) {
    throw new Error(`Fixed-column calibration failed: ${kept}/${n}; Wilson 95% interval ${low} to ${high} excludes ${alpha}. No results written.`);
  }
  return result;
}

function calibration() {
  let kept = 0;
  for (let seed = 1; seed <= searches; seed++) kept += search(seed, { ...worlds[0], tries: 1 });
  return assertCalibration(kept, searches);
}

function summarize(rows, realSharpe) {
  return Object.fromEntries(["R1", "R2", "R3"].map(rule => {
    const index = design.per_search_fields.indexOf(rule);
    const kept = rows.filter(row => row[index] === 1);
    const summary = estimate(kept.length, rows.length);
    if (realSharpe) {
      const real = kept.filter(row => row[1] === 1).length;
      summary.kept_real = estimate(real, rows.length);
      summary.kept_another = estimate(kept.length - real, rows.length);
    }
    return [rule, summary];
  }));
}

async function provenance() {
  const engine = new URL("../desk/assets/engine/", import.meta.url);
  const files = ["tools/search-experiment.mjs", "desk/verify/reference-vectors.json",
    ...(await readdir(engine)).filter(name => name.endsWith(".js")).sort().map(name => `desk/assets/engine/${name}`)];
  const hashes = {};
  for (const file of files) {
    const bytes = await readFile(new URL(`../${file}`, import.meta.url));
    hashes[file] = createHash("sha256").update(bytes).digest("hex");
  }
  return { trialgate_commit: TRIALGATE_COMMIT, reference_vectors_sha256: REFERENCE_VECTORS_SHA256, files_sha256: hashes };
}

function rowsFor(world, limit) {
  return Array.from({ length: limit }, (_, index) => search(index + 1, world));
}

async function run(check) {
  setPriority(constants.priority.PRIORITY_LOW);
  const folder = new URL("../conformance/experiment/", import.meta.url);
  const target = new URL("results.json", folder);
  const calibrated = calibration();
  console.log(`Fixed column: ${calibrated.kept}/${calibrated.n}, Wilson 95% ${calibrated.wilson95.join(" to ")}`);
  const metadata = { design, calibration: calibrated, provenance: await provenance() };
  if (check) {
    const stored = JSON.parse(await readFile(target, "utf8"));
    const { worlds: storedWorlds, ...storedMetadata } = stored;
    assert.deepEqual(storedMetadata, metadata);
    assert.equal(storedWorlds.length, worlds.length);
    for (const [index, world] of worlds.entries()) {
      const { counts, per_search: rows, ...record } = storedWorlds[index];
      assert.deepEqual(record, world);
      assert.equal(rows.length, searches);
      assert.ok(rows.every((row, i) => row.length === design.per_search_fields.length && row[0] === i + 1));
      assert.deepEqual(rows.slice(0, 50), rowsFor(world, 50), `${world.id} seed comparison`);
      assert.deepEqual(counts, summarize(rows, world.realSharpe));
      console.log(`${world.id}: 50 searches and stored counts verified`);
    }
    return;
  }

  const results = [];
  for (const world of worlds) {
    const rows = rowsFor(world, searches);
    const counts = summarize(rows, world.realSharpe);
    results.push({ ...world, counts, per_search: rows });
    console.log(`${world.id}: ${["R1", "R2", "R3"].map(rule => counts[rule].kept).join(" / ")}`);
  }
  await mkdir(folder, { recursive: true });
  await writeFile(target, `${JSON.stringify({ ...metadata, worlds: results })}\n`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await run(process.argv.includes("--check"));
}
