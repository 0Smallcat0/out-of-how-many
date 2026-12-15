import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Engine } from "../desk/runtime/engine.js";
import { TrialRegistry, REGISTRY_KEY } from "../desk/assets/registry.js";
import { TrialDesk } from "../desk/assets/trial-desk.js";
import { registerActions } from "../desk/site-actions.js";

const base = "https://desk.test";
const file = path => readFile(new URL(`../desk/${path}`, import.meta.url), "utf8");
const manifest = JSON.parse(await file("agent-manifest.json"));
const network = await file("trial_desk.network.json");
const links = await file("links.json");
const raw = "-0.004398123456789";
const original = JSON.parse(await file("samples/optimizer-epochs.json"));
original.input.matrix[0][0] = Number(raw);

function tool(name, args = {}) {
  return { tool: name, args };
}

function toolResult({ messages }, last = true) {
  const receipts = messages.filter(message => message.role === "tool");
  return JSON.parse(receipts.at(last ? -1 : 0).content);
}

// Upstream fake-sites and scripted-model pattern: all fetches are fixtures, and
// chat() dispatches one scripted reply while capturing the model's actual input.
async function arrange(t, steps) {
  Object.defineProperty(globalThis, "location", { value: new URL(base), configurable: true });
  t.after(() => { delete globalThis.location; });
  const storage = new Map();
  const desk = new TrialDesk(new TrialRegistry(() => ({
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  })));
  desk.load("optimizer-epochs.json", JSON.stringify(original));
  t.mock.method(globalThis, "fetch", async url => {
    const fixtures = new Map([
      [`${base}/agent-manifest.json`, JSON.stringify({ ...manifest, actions: { ...manifest.actions, module: undefined } })],
      [`${base}/trial_desk.network.json`, network],
      [`${base}/links.json`, links],
    ]);
    const href = new URL(url).href;
    assert.ok(fixtures.has(href), `Unexpected fetch: ${href}`);
    return new Response(fixtures.get(href));
  });
  const engine = new Engine({ originUrl: base, byokKey: "sk-test-not-a-real-key" });
  const loaded = await engine.loadTop();
  assert.deepEqual(loaded.validation.errors, []);
  const scope = { base, network: "trial_desk" };
  registerActions({ register: def => engine.actions.register(scope, def) }, desk);
  const calls = [];
  engine.top.llm = {
    async chat(request) {
      const call = { messages: [...request.messages], tools: [...request.tools] };
      const step = steps[calls.length];
      calls.push(call);
      assert.ok(step, `Unexpected model call ${calls.length}`);
      assert.ok(call.messages[0].content.length + JSON.stringify(call.tools).length < 16000);
      const reply = typeof step === "function" ? step(call) : step;
      if (!reply.tool) return { content: reply.text, toolCalls: [] };
      assert.ok(call.tools.some(entry => entry.function.name === reply.tool), `Tool absent: ${reply.tool}`);
      return { content: "", toolCalls: [{
        id: `call-${calls.length}`, type: "function",
        function: { name: reply.tool, arguments: JSON.stringify(reply.args) },
      }] };
    },
  };
  return { engine, calls, storage };
}

function examinerText(call) {
  return toolResult(call).text;
}

test("intake reads the file count, asks about outside runs, and hands confirmed counts to the examiner", async t => {
  const { engine, calls } = await arrange(t, [
    tool("website_list_loaded_trials"),
    call => {
      const { result } = toolResult(call);
      assert.equal(result.known_trials, 8);
      return { text: "The file contains 8 trials. Did you make any others outside this file and local registry?" };
    },
    tool("website_list_loaded_trials"),
    call => {
      const { result } = toolResult(call);
      return tool("examiner", { request: JSON.stringify({
        version: result.version, expected_known_trials: result.known_trials,
        outside_runs: [{ source: "Tuesday session", count: 2 }],
      }) });
    },
    call => tool("website_check_trials", JSON.parse(call.messages.find(message => message.role === "user").content)),
    call => {
      const { status, result } = toolResult(call);
      assert.equal(status, "succeeded");
      assert.equal(result.trials.total, 10);
      assert.equal(result.trials.outside[0].source, "Tuesday session");
      return { text: `${result.qualification}. PBO ${result.pbo}; DSR ${result.dsr.toFixed(3)}. ${result.coverage_note}` };
    },
    call => ({ text: examinerText(call) }),
  ]);
  const intake = await engine.runTurn("Please check my loaded file.");
  assert.match(intake.text, /8 trials.*any others/);
  assert.ok(!engine.trace.events.some(event => event.tool === "website_check_trials"));
  const answer = await engine.runTurn("I confirm there were 2 other runs from Tuesday session, 10 total.");
  assert.match(answer.text, /NOT QUALIFIED\. PBO 1; DSR 0\.\d+\. DSR counts all 10 trials/);
  assert.equal(calls.length, 7);
  assert.deepEqual(calls[0].tools.map(entry => entry.function.name), ["website_list_loaded_trials", "examiner", "render_cruse"]);
  assert.ok(calls[4].tools.some(entry => entry.function.name === "website_check_trials"));
  assert.ok(!calls[4].tools.some(entry => entry.function.name === "website_list_loaded_trials"));
  assert.doesNotMatch(JSON.stringify(calls), new RegExp(raw.replace(".", "\\.")));
  assert.doesNotMatch(JSON.stringify(engine.trace.export()), new RegExp(raw.replace(".", "\\.")));
  assert.deepEqual(engine.slyData, {});
});

test("only approval executes the irreversible action and the runtime shows the exact destination and arguments", async t => {
  const entry = { strategy: "optimizer-epochs.json", trial_id: "run-9", source: "earlier session" };
  const sequence = status => [
    tool("examiner", { request: "Commit the visitor's explicitly requested outside trial." }),
    tool("website_commit_trial", entry),
    call => {
      const receipt = toolResult(call);
      assert.equal(receipt.status, status);
      if (status === "succeeded") assert.equal(receipt.result.count, 1);
      return { text: status };
    },
    call => ({ text: examinerText(call) }),
  ];
  const { engine, storage } = await arrange(t, [...sequence("cancelled"), ...sequence("succeeded")]);
  let approval = false;
  let reviews = 0;
  engine.onActionConfirm = async ([item]) => {
    reviews++;
    assert.equal(item.origin, base);
    assert.equal(item.action, "commit_trial");
    assert.equal(item.effect, "irreversible");
    assert.deepEqual(item.arguments, entry);
    assert.equal(storage.get(REGISTRY_KEY), undefined);
    return approval;
  };
  assert.equal((await engine.runTurn("Commit my outside trial.")).text, "cancelled");
  assert.equal(storage.get(REGISTRY_KEY), undefined);
  approval = true;
  assert.equal((await engine.runTurn("Commit it now.")).text, "succeeded");
  assert.equal(JSON.parse(storage.get(REGISTRY_KEY)).length, 1);
  assert.equal(reviews, 2);
});
