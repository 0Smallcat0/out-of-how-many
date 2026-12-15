import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { ActionRegistry } from "../desk/runtime/actions.js";
import { parseTrialCsv } from "../desk/assets/engine/parse.js";
import { TrialRegistry, REGISTRY_KEY } from "../desk/assets/registry.js";
import { TrialDesk } from "../desk/assets/trial-desk.js";
import { registerActions } from "../desk/site-actions.js";

const scope = { base: "https://desk.test", network: "trial_desk" };
const fixture = await readFile(new URL("../desk/samples/optimizer-epochs.json", import.meta.url), "utf8");
const manifest = JSON.parse(await readFile(new URL("../desk/agent-manifest.json", import.meta.url)));
const initialCommit = { strategy: "optimizer-epochs.json", trial_id: "run-9", source: "earlier session" };

function arrange() {
  const items = new Map();
  const storage = {
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, String(value)),
  };
  const registry = new TrialRegistry(() => storage);
  const desk = new TrialDesk(registry);
  const definitions = new ActionRegistry();
  registerActions({ register: def => definitions.register(scope, def) }, desk);
  const call = (name, args = {}) => {
    const action = definitions.catalog(scope).find(entry => entry.name === name);
    return definitions.entries.get(action.ref).execute(args);
  };
  return { desk, registry, storage, definitions, call };
}

test("manifest actions are registered as local reads or as the irreversible commit", () => {
  const { definitions } = arrange();
  assert.deepEqual(definitions.catalog(scope).map(({ name, effect, availability }) =>
    [name, effect, availability]), manifest.actions.agentTools.map(name =>
    [name, name === "commit_trial" ? "irreversible" : "read", "local-only"]));
});

test("optimizer upload exports metadata and full matrix gates, with 5 and 6 outside the page", async () => {
  const { desk, call, storage } = arrange();
  assert.deepEqual(await call("list_loaded_trials"), { ok: true, loaded: false });
  assert.equal((await call("check_trials", { version: 1, expected_known_trials: 8 })).field, "file");
  const { version } = desk.load("optimizer-epochs.json", fixture);
  const meta = await call("list_loaded_trials");
  assert.equal(meta.trial_count, 8);
  assert.equal(meta.periods, 183);
  assert.equal(meta.candidate_trial_id, 4);
  assert.equal(meta.columns[3], "Epoch 4");
  assert.equal(meta.matrix, undefined);
  meta.columns[0] = "mutated";
  const result = await call("check_trials", { version, expected_known_trials: 8 });
  assert.equal(result.evidence, "trial matrix");
  assert.equal(result.qualification, "NOT QUALIFIED");
  assert.equal(result.pbo, 1);
  assert.equal(result.dsr, 0.3573567560314125);
  assert.equal(result.splits, 12870);
  assert.deepEqual(result.checks.map(entry => entry.gate.match(/gate (\d)/)[1]), ["2", "3", "4", "8", "9"]);
  assert.deepEqual(result.outside_page.map(step => [step.gate, step.passed]), [[5, undefined], [6, undefined]]);
  assert.equal((await call("list_loaded_trials")).columns[0], "Epoch 1");
  assert.equal(storage.getItem(REGISTRY_KEY), null);
  const stop = await call("check_trials", { version, expected_known_trials: 8, stop_loss_fraction: 0.15 });
  assert.ok(stop.checks.some(check => check.gate.includes("gate 7")));
});

test("file or registry changes require fresh intake, and outside counts affect DSR only", async () => {
  const { desk, call } = arrange();
  const first = desk.load("optimizer-epochs.json", fixture);
  assert.equal(desk.load("broken.csv", "a,b\n1").ok, false);
  assert.deepEqual(desk.metadata(), first);
  assert.equal((await call("commit_trial", initialCommit)).ok, true);
  assert.equal((await call("check_trials", { version: first.version, expected_known_trials: 8 })).field, "expected_known_trials");
  const args = { version: first.version, expected_known_trials: 9, outside_runs: [{ source: "different export", count: 2 }] };
  const result = await call("check_trials", args);
  assert.deepEqual(result.trials, { loaded: 8, committed: 1, outside: args.outside_runs, total: 11, pbo_coverage: 8 });
  assert.equal(result.pbo, 1);
  assert.ok(result.dsr < 0.3573567560314125);
  assert.match(result.coverage_note, /DSR counts all 11 trials. PBO uses only the 8 loaded columns/);
  assert.deepEqual(result.registry, { gate: 1, status: "local chain verified" });
  assert.equal((await call("check_trials", { ...args, outside_runs: [...args.outside_runs, { source: " Different export ", count: 1 }] })).field, "source");
  desk.select({ strategy: "another strategy", candidate: 4, periodsPerYear: 365 });
  assert.equal((await call("check_trials", args)).field, "version");
  assert.equal((await call("list_loaded_trials")).committed_trials, 0);
});

test("CSV respects the selected candidate and foreign trial metadata cannot disable gates", async () => {
  const { desk, call } = arrange();
  const rows = Array.from({ length: 32 }, (_, i) => `${(i % 5) / 100},${i % 2 ? 0.02 : -0.004},0.001`);
  desk.load("matrix.csv", ["first,second,candidate_period_cost", ...rows].join("\n"));
  const selection = desk.select({ strategy: "csv", candidate: 2, periodsPerYear: 252 });
  const result = await call("check_trials", { version: selection.version, expected_known_trials: 2 });
  assert.equal(result.candidate_trial_id, 2);
  assert.equal(result.checks.at(-1).gate, "cost stress (gate 9)");
  const optimizer = JSON.parse(fixture);
  optimizer.input.min_dsr = 0;
  optimizer.input.require_declared_costs = false;
  optimizer.input.cost_multiplier = null;
  const { version } = desk.load("optimizer-epochs.json", JSON.stringify(optimizer));
  const exam = await call("check_trials", { version, expected_known_trials: 8 });
  assert.equal(exam.checks.find(check => check.gate.includes("gate 4")).threshold, 0.95);
  assert.equal(exam.checks.length, 5);
});

test("a passing matrix becomes incomplete when an outside attempt has no return column", async () => {
  const { desk, call } = arrange();
  const { matrix, candidate_period_costs } = parseTrialCsv(
    await readFile(new URL("../desk/samples/planted-edge.csv", import.meta.url), "utf8"),
  );
  const input = {
    matrix, candidate_period_costs, candidate_trial_id: 1, periods_per_year: 252,
    cost_assumptions: matrix[0].map(() => ({ per_period_cost_bps: 0.5 })),
  };
  const { version } = desk.load("planted.json", JSON.stringify({ format: "optimizer-epochs-v1", input }));
  const args = { version, expected_known_trials: 5 };
  assert.equal((await call("check_trials", args)).qualification, "INCOMPLETE EVIDENCE");
  assert.equal((await call("check_trials", { ...args, outside_runs: [] })).qualification, "QUALIFIED");
  const outside_runs = [{ source: "Earlier session", count: 1 }];
  const checked = await call("check_trials", { ...args, outside_runs });
  assert.ok(checked.checks.every(gate => gate.passed));
  assert.equal(checked.qualification, "INCOMPLETE EVIDENCE");
});

test("summary, normal-null luck warning and numbered gates keep their evidence limits", async () => {
  const { call } = arrange();
  const summary = { observed_sharpe: 0.1, trial_sharpe_variance: 0.002, observations: 1100, effective_trials: 8, skewness: 0, kurtosis: 3 };
  const result = await call("check_summary", { ...summary, nonzero_observations: 999 });
  assert.equal(result.evidence, "conditional summary");
  assert.equal(result.checks[0].observed, 999);
  assert.equal(result.qualification, undefined);
  assert.equal((await call("check_summary", { ...summary, nonzero_observations: 1200 })).field, "nonzero_observations");
  const warning = await call("best_of_n", { observed: 2.15, trials: 20 });
  assert.equal(warning.evidence, "luck warning");
  assert.equal(warning.null_model, "independent normal draws");
  assert.ok(warning.probability_at_least_as_large > 0.25 && warning.probability_at_least_as_large < 0.30);
  assert.equal(warning.qualification, undefined);
  assert.equal((await call("explain_gate", { gate: 5 })).outside_page[0].status, "outside this page");
  assert.equal((await call("explain_gate", { gate: 6 })).outside_page[0].status, "outside this page");
});

test("every action refuses invalid arguments without a write or an exception", async () => {
  const { call, storage } = arrange();
  const cases = [
    ["list_loaded_trials", { stray: 1 }, "stray"],
    ["check_trials", { version: 1, expected_known_trials: 8, outside_runs: [{ count: 0 }] }, "outside_runs[0].source"],
    ["check_summary", {}, "observed_sharpe"],
    ["best_of_n", { observed: 1, trials: 0 }, "trials"],
    ["explain_gate", { gate: 10 }, "gate"],
    ["run_noise_demo", { stray: true }, "stray"],
    ["commit_trial", { ...initialCommit, trial_id: " " }, "trial_id"],
  ];
  for (const [name, args, field] of cases) {
    const result = await call(name, args);
    assert.deepEqual(Object.keys(result), ["ok", "reason", "field"]);
    assert.equal(result.ok, false, name);
    assert.equal(result.field, field, name);
    assert.ok(result.reason);
  }
  assert.equal(storage.getItem(REGISTRY_KEY), null);
});

test("registry serializes competing appends, rejects duplicate IDs and detects tampering", async () => {
  const { call, registry, storage } = arrange();
  const second = { ...initialCommit, trial_id: "run-10" };
  const [first, next] = await Promise.all([call("commit_trial", initialCommit), call("commit_trial", second)]);
  assert.equal(first.count, 1);
  assert.equal(next.count, 2);
  assert.equal(next.entry.previous, first.entry.hash);
  assert.match(first.entry.hash, /^[a-f0-9]{64}$/);
  const snapshot = storage.getItem(REGISTRY_KEY);
  assert.equal((await call("commit_trial", second)).field, "trial_id");
  assert.equal(storage.getItem(REGISTRY_KEY), snapshot);
  assert.deepEqual((await registry.verify()).entries, [first.entry, next.entry]);
  const entries = JSON.parse(snapshot);
  entries[0].source = "changed";
  storage.setItem(REGISTRY_KEY, JSON.stringify(entries));
  assert.equal((await registry.verify()).field, "registry");
  assert.equal((await call("commit_trial", { ...second, trial_id: "run-11" })).field, "registry");
});

test("case-insensitive strategy matching preserves a legacy hash chain", async () => {
  const { call, desk, registry, storage } = arrange();
  const [first, next] = await Promise.all([call("commit_trial", initialCommit),
    call("commit_trial", { ...initialCommit, strategy: " OPTIMIZER-EPOCHS.JSON ", trial_id: "run-10" })]);
  assert.equal(next.count, 2);
  assert.equal((await registry.preflight({ ...initialCommit, strategy: " OPTIMIZER-EPOCHS.JSON " })).field, "trial_id");
  // This exact pair was accepted by the old writer, which compared stored spelling.
  const legacy = { ...next.entry, trial_id: first.entry.trial_id };
  const payload = [legacy.sequence, legacy.previous, legacy.strategy, legacy.trial_id, legacy.source, legacy.committed_at];
  legacy.hash = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(payload)))).toString("hex");
  const snapshot = JSON.stringify([first.entry, legacy]);
  storage.setItem(REGISTRY_KEY, snapshot);
  assert.deepEqual((await registry.verify()).entries, [first.entry, legacy]);
  desk.load("Optimizer-Epochs.json", fixture);
  assert.equal((await call("list_loaded_trials")).committed_trials, 2);
  const summary = await call("best_of_n", { observed: 2, trials: 5, strategy: " Optimizer-Epochs.JSON " });
  assert.equal(summary.committed_trials, 2);
  const conditional = await call("check_summary", {
    observed_sharpe: 0.1, trial_sharpe_variance: 0.002, observations: 1100, effective_trials: 8,
    skewness: 0, kurtosis: 3, strategy: " Optimizer-Epochs.JSON ",
  });
  assert.equal(conditional.committed_trials, 2);
  assert.equal(storage.getItem(REGISTRY_KEY), snapshot);
});

test("random-walk read uses the shipped fixture without replacing the active file", async t => {
  const { desk, call } = arrange();
  const before = desk.load("optimizer-epochs.json", fixture);
  const sample = await readFile(new URL("../desk/samples/noise-450.csv", import.meta.url), "utf8");
  t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url.href, new URL("../desk/samples/noise-450.csv", import.meta.url).href);
    return new Response(sample);
  });
  const result = await call("run_noise_demo");
  assert.equal(result.qualification, "NOT QUALIFIED");
  assert.equal(result.trials.total, 450);
  assert.equal(result.candidate_trial_id, 391);
  assert.ok(Math.abs(result.dsr - 0.603118206122973) < 1e-12);
  assert.deepEqual(desk.metadata(), before);
});
