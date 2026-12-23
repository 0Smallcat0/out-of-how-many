import assert from "node:assert/strict";
import { test } from "node:test";
import { registerActions } from "../desk/bridge/bridge-actions.js";
import { shelfSamples } from "../tools/shelf-samples.mjs";

const actions = new Map();
registerActions({ register: definition => actions.set(definition.name, definition) });

test("bridge exposes exactly four public reads", () => {
  assert.deepEqual([...actions.keys()], ["check_summary", "best_of_n", "best_score", "explain_gate"]);
  for (const action of actions.values()) {
    assert.equal(action.effect, "read");
    assert.equal(action.availability, "bridge");
    assert.deepEqual(action.callerOrigins, ["*"]);
    assert.equal(action.slyData, undefined);
  }
});

test("bridge calculates both summary checks from caller numbers and reads no outside state", async t => {
  const { epochs, planted } = await shelfSamples();
  const mustNotRead = () => assert.fail("A public read touched private or external state.");
  t.mock.method(globalThis, "fetch", mustNotRead);
  for (const field of ["localStorage", "document"]) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, field);
    Object.defineProperty(globalThis, field, { configurable: true, get: mustNotRead });
    t.after(() => previous ? Object.defineProperty(globalThis, field, previous) : delete globalThis[field]);
  }
  const check = actions.get("check_summary").execute;
  const failed = check(epochs);
  const passed = check(planted);
  assert.equal(failed.ok, true);
  assert.equal(failed.dsr.deflated_sharpe_ratio.toFixed(3), "0.357");
  assert.equal(failed.dsr.observations, 183);
  assert.deepEqual(failed.checks.map(({ gate, passed, observed }) => [gate, passed, Number(observed.toFixed(3))]), [
    ["data floor (gate 2)", false, 14], ["DSR (gate 4)", false, 0.357],
  ]);
  assert.equal(passed.dsr.deflated_sharpe_ratio.toFixed(4), "0.9998");
  assert.deepEqual(passed.checks.map(({ passed }) => passed), [true, true]);
  assert.equal(passed.checks[0].observed, 2000);
  assert.equal(passed.verdict, "Passed the summary check. Full check needs the file.");
  assert.equal(failed.verdict, "Best label removed");
  for (const result of [passed, failed]) {
    assert.match(result.assumes, /aligned returns and costs/);
    for (const key of ["qualification", "passed", "committed_trials"]) assert.equal(key in result, false);
  }
  assert.equal(check({ ...epochs, strategy: "any" }).ok, false);
  assert.equal(check({ ...epochs, nonzero_observations: 184 }).ok, false);
  assert.equal(actions.get("best_of_n").execute({ observed: 2.15, trials: 20 }).ok, true);
  assert.equal(actions.get("best_score").execute({ best_correct: 39, average_correct: 32.5, questions: 50, tries: 12 }).evidence, "luck check on scores");
  assert.equal(actions.get("explain_gate").execute({ gate: 2 }).gate, 2);
});
