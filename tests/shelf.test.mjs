import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { ActionRegistry } from "../desk/runtime/actions.js";
import { approvedSummary, createShelfReview, privateExample, summaryLabel, summaryNames, summaryRequest } from "../shelf/assets/review.js";
import { summaryReads, SUMMARY_FIELDS } from "../desk/assets/summary-reads.js";
import { deskNetwork, deskOrigin, shelfOrigin } from "../tools/site-origins.mjs";
import { shelfSamples } from "../tools/shelf-samples.mjs";

const read = async name => JSON.parse(await readFile(new URL(`../shelf/${name}`, import.meta.url), "utf8"));
const samples = await read("samples.json");

test("shelf publishes exactly two agents and a closed, exact desk link", async () => {
  const manifest = await read("agent-manifest.json");
  const network = await read("strategy_shelf.network.json");
  const agents = network.tools.filter(agent => agent.instructions);
  assert.deepEqual(agents.map(agent => agent.name), ["shelf_keeper", "summary_clerk"]);
  assert.ok(agents[1].tools.includes(deskNetwork));
  assert.deepEqual(network.link_labels, { [deskNetwork]: "Trial desk" });
  assert.deepEqual(manifest.allowed_peers, [deskOrigin]);
  assert.equal(manifest.peer_policy.mode, "closed");
  assert.equal(agents[1].allow?.to_downstream?.sly_data, undefined);
});

test("both whole requests fit the consent card and round-trip the shipped sample figures", async () => {
  assert.deepEqual(samples, await shelfSamples());
  for (const args of Object.values(samples)) {
    const request = summaryRequest(args);
    assert.ok(request.length <= 140);
    const named = Object.fromEntries(request.slice("Check summary ".length).split(" ").map(entry => entry.split("=")));
    const parsed = Object.fromEntries(SUMMARY_FIELDS.map(field => [field, Number(named[summaryNames[field]])]));
    assert.deepEqual(Object.keys(named), Object.values(summaryNames));
    assert.deepEqual(parsed, Object.fromEntries(SUMMARY_FIELDS.map(field => [field, Number(args[field].toPrecision(6))])));
    const original = summaryReads.check_summary.execute(args);
    const approved = summaryReads.check_summary.execute(parsed);
    assert.equal(approved.dsr.deflated_sharpe_ratio.toFixed(4), original.dsr.deflated_sharpe_ratio.toFixed(4));
    assert.deepEqual(approved.checks.map(check => check.passed), original.checks.map(check => check.passed));
  }
});

test("a single failed check removes best and two passed checks only call for the matrix", () => {
  const result = summaryReads.check_summary.execute(samples.planted);
  const receipt = { status: "succeeded", result };
  assert.equal(summaryLabel(receipt), "Passed the summary check. Full check needs the file.");
  result.checks[1].passed = false;
  assert.equal(summaryLabel(receipt), "Best label removed");
  assert.equal(summaryLabel({ status: "unknown", result }), null);
  assert.equal(summaryLabel({ status: "succeeded", result: { ok: true, checks: [{ passed: false }] } }), null);
});

test("only one reviewed and matching receipt can reach the shelf renderer", async () => {
  const actions = new ActionRegistry();
  let calls = 0;
  const ref = actions.register({ base: deskOrigin, network: "trial_desk" }, {
    name: "check_summary", effect: "read", availability: "bridge",
    ...summaryReads.check_summary,
    execute(args) {
      calls++;
      return summaryReads.check_summary.execute(args);
    },
  });
  let decision = "decline";
  let cards = 0;
  let mismatched = false;
  let outgoing;
  const engine = {
    actions, top: { base: shelfOrigin }, resetHistory() {},
    async onConsent() { cards++; return decision; },
    async runTurn(request, { slyData }) {
      assert.deepEqual(slyData, { account_context: privateExample });
      assert.ok(!request.includes(privateExample.notes));
      const info = { kind: "network", requestText: request, peerOrigin: new URL(deskOrigin).host };
      assert.equal(await this.onConsent({ ...info, requestText: request + " changed" }), "decline");
      if (await this.onConsent(info) !== "decline") {
        const argumentsGiven = mismatched ? samples.epochs : approvedSummary(samples.epochs);
        const plan = this.actions.prepare({ kind: "action", action: ref, arguments: argumentsGiven });
        await this.actions.execute(plan, async () => true, "demo");
        await assert.rejects(this.actions.execute(plan, async () => true, "repeat"), /approved public figures/);
      }
      return { text: "The model thinks the strategy deserves to keep its best label." };
    },
  };
  const review = createShelfReview(engine, deskNetwork, (request, args) => { outgoing = { request, args }; });
  assert.match((await review(samples.epochs)).message, /declined/);
  assert.equal(calls, 0);
  decision = "allow";
  assert.equal((await review(samples.epochs)).label, "Best label removed");
  assert.equal(calls, 1);
  assert.deepEqual(outgoing, { request: summaryRequest(samples.epochs), args: approvedSummary(samples.epochs) });
  assert.equal(cards, 2);
  mismatched = true;
  await assert.rejects(review(samples.epochs), /approved public figures/);
  assert.equal(calls, 1);
});

test("without a model key the page sends only the approved figures through one bridge read", async () => {
  const cards = [];
  let decision = "decline";
  const sent = [];
  const engine = {
    actions: new ActionRegistry(), top: { base: shelfOrigin }, resetHistory() {},
    async onConsent(info) { cards.push(info); return decision; },
    async runTurn() { throw new Error("The model path must not run."); },
  };
  let outgoing;
  const review = createShelfReview(engine, deskNetwork, (request, args) => { outgoing = { request, args }; });
  const readDesk = async args => { sent.push(args); return summaryReads.check_summary.execute(args); };
  assert.match((await review.direct(samples.epochs, readDesk)).message, /declined/);
  assert.equal(sent.length, 0);
  decision = "allow";
  const checked = await review.direct(samples.epochs, readDesk);
  assert.equal(checked.label, "Best label removed");
  assert.equal(checked.receipt.result.dsr.deflated_sharpe_ratio.toFixed(4), "0.3574");
  assert.deepEqual(sent, [approvedSummary(samples.epochs)]);
  assert.deepEqual(outgoing, { request: summaryRequest(samples.epochs), args: approvedSummary(samples.epochs) });
  assert.ok(cards.every(card => card.requestText === outgoing.request && card.peerOrigin === new URL(deskOrigin).host));
  assert.ok(!JSON.stringify([sent, cards]).includes(privateExample.notes));
  assert.equal((await review.direct(samples.planted, readDesk)).label, "Passed the summary check. Full check needs the file.");
  await assert.rejects(review.direct(samples.epochs, async () => { throw new Error("Action bridge unavailable."); }), /unavailable/);
  assert.equal((await review.direct(samples.epochs, async () => ({ ok: false }))).label, undefined);
});
