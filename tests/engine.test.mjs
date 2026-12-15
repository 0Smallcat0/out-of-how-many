import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { bestOfN } from "../desk/assets/engine/bestofn.js";
import { deflatedSharpeRatio } from "../desk/assets/engine/dsr.js";
import { checkSummary, checkTrials, evaluateGates } from "../desk/assets/engine/gates.js";
import { normalCdf, normalInvCdf } from "../desk/assets/engine/normal.js";
import { parseOptimizerEpochs, parseTrialCsv } from "../desk/assets/engine/parse.js";
import { probabilityOfBacktestOverfitting } from "../desk/assets/engine/pbo.js";
import { REFERENCE_VECTORS_SHA256, TRIALGATE_COMMIT } from "../desk/assets/engine/version.js";

const bytes = readFileSync(new URL("../desk/verify/reference-vectors.json", import.meta.url));
const { schema_version, trialgate_commit, vectors } = JSON.parse(bytes, (_key, value) => {
  if (value !== null && typeof value === "object" && "$float" in value) {
    return { nan: NaN, inf: Infinity, "-inf": -Infinity }[value.$float];
  }
  return value;
});

const operations = {
  bestOfN,
  cdf: normalCdf,
  dsr: deflatedSharpeRatio,
  gates: evaluateGates,
  invCdf: normalInvCdf,
  pbo: probabilityOfBacktestOverfitting,
  summary: checkSummary,
  trials: checkTrials,
};

function equivalent(actual, expected, field) {
  if (typeof expected === "number" && Number.isFinite(expected)) {
    const tolerance = Math.max(1, Math.abs(expected)) * 1e-9;
    assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
      `${field}: got ${actual}, expected ${expected} within ${tolerance}`);
  } else if (expected !== null && typeof expected === "object") {
    assert.equal(Array.isArray(actual), Array.isArray(expected), field);
    assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), field);
    for (const key of Object.keys(expected)) equivalent(actual[key], expected[key], `${field}.${key}`);
  } else {
    assert.equal(actual, expected, field);
  }
}

function loadSample(name, metadata) {
  const text = readFileSync(new URL(`../desk/samples/${name}`, import.meta.url), "utf8");
  if (name.endsWith(".json")) {
    const result = parseOptimizerEpochs(text);
    assert.equal(result.ok, true, result.reason);
    return result.input;
  }
  const result = parseTrialCsv(text);
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.columns.length, metadata.registered_trials);
  return { ...metadata, matrix: result.matrix, candidate_period_costs: result.candidate_period_costs };
}

for (const { category, name, operation, args, expected, sample } of vectors) {
  test(`${category}: ${name}`, () => {
    const input = sample ? [loadSample(sample, args[0])] : args;
    equivalent(operations[operation](...input), expected, name);
  });
}

test("reference file is the exact oracle artifact identified by the engine", () => {
  assert.equal(schema_version, 1);
  assert.match(TRIALGATE_COMMIT, /^[a-f0-9]{40}$/);
  assert.equal(trialgate_commit, TRIALGATE_COMMIT);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), REFERENCE_VECTORS_SHA256);
});

test("CSV maps headers, line endings, quotes, and refuses incomplete or nonfinite rows", () => {
  assert.deepEqual(parseTrialCsv('\uFEFF"first, trial","second ""trial""",candidate_period_cost\r\n1e-3,0,.0002\r\n-2e-4,-0,0\r\n'), {
    ok: true, columns: ["first, trial", 'second "trial"'], matrix: [[1e-3, 0], [-2e-4, -0]],
    candidate_period_costs: [0.0002, 0],
  });
  for (const csv of ["", "a,b\n0", 'a,b\n"0,1', "a,b\n0,", "a,b\n0,nan", "a,b\n0,inf", "a,a\n0,1"]) {
    const result = parseTrialCsv(csv);
    assert.equal(result.ok, false, csv);
    assert.deepEqual(Object.keys(result).sort(), ["field", "ok", "reason"]);
  }
  assert.equal(parseOptimizerEpochs("{}").ok, false);
  assert.equal(parseOptimizerEpochs("{").ok, false);
});

test("normal CDF retains the lower tail used by the stop model", () => {
  const tail = 7.619853024160595e-24;
  assert.ok(Math.abs(normalCdf(-10) / tail - 1) <= 1e-12);
  assert.throws(() => normalInvCdf(1), RangeError);
  assert.throws(() => normalInvCdf(0), RangeError);
});
