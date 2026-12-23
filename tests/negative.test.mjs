import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { mountFailureDrawer, runFailure } from "../desk/assets/failure-drawer.js";
import { deskOrigin } from "../tools/site-origins.mjs";

test("all seven failure examples are disabled until their click handlers are installed", async t => {
  const html = await readFile(new URL("../desk/index.html", import.meta.url), "utf8");
  const buttons = [...html.matchAll(/<button [^>]*data-failure="[^"]+"[^>]*>/g)].map(([tag]) => ({
    disabled: /\bdisabled\b/.test(tag),
    addEventListener(name, listener) {
      assert.equal(this.disabled, true);
      assert.equal(name, "click");
      this.listener = listener;
    },
  }));
  assert.equal(buttons.length, 7);
  const drawer = { querySelectorAll: () => buttons, querySelector: () => ({}) };
  globalThis.document = { getElementById: () => drawer };
  t.after(() => { delete globalThis.document; });
  mountFailureDrawer();
  assert.ok(buttons.every(b => !b.disabled && typeof b.listener === "function"));
});

function fixtures(t) {
  const requests = [];
  globalThis.location = new URL(deskOrigin);
  t.after(() => { delete globalThis.location; });
  t.mock.method(globalThis, "fetch", async input => {
    const url = new URL(input);
    requests.push(url.href);
    assert.equal(url.origin, deskOrigin);
    try {
      return new Response(await readFile(new URL(`../desk${url.pathname}`, import.meta.url)));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      return new Response(null, { status: 404 });
    }
  });
  return requests;
}

test("invalid network stops at actual compile validation", async t => {
  fixtures(t);
  const run = await runFailure("invalid");
  assert.match(run.message, /failed validation.*missing_worker/);
  assert.equal(run.modelCalls, 0);
  assert.equal(run.trace.find(event => event.kind === "compile" && event.phase === "end").status, "error");
});

test("a composition cycle is removed from the model tools and visible on the page", async t => {
  const requests = fixtures(t);
  const run = await runFailure("cycle");
  assert.match(run.message, /Composition cycle.*already visited/);
  assert.ok(run.cycleTools.includes("worker"));
  assert.ok(!run.cycleTools.includes("diagnostics_cycle_cycle"));
  assert.ok(run.trace.some(event => event.kind === "composition_skip"));
  assert.ok(!run.trace.some(event => event.kind === "remote_fetch"));
  assert.equal(requests.filter(url => url.endsWith("agent-manifest.json")).length, 1);
});

test("runtime skips requests over the agent budget and the drawer exposes the limit", async t => {
  fixtures(t);
  const run = await runFailure("budget");
  assert.match(run.message, /limit of 24 agent invocations/);
  assert.equal(run.trace.filter(event => event.kind === "agent" && event.phase === "start").length, 24);
  assert.equal(run.trace.filter(event => event.kind === "composition_limit").length, 2);
});

test("approved but unlisted origin fails policy before any network request", async t => {
  const requests = fixtures(t);
  const cards = [];
  const run = await runFailure("denied", { consent: async info => { cards.push(info); return "allow"; } });
  assert.equal(cards.length, 1);
  assert.equal(cards[0].peerOrigin, "blocked.invalid");
  assert.match(run.message, /blocked\.invalid.*allowed_peers/);
  assert.ok(!requests.some(url => url.includes("blocked.invalid")));
});

test("a missing key fails before the model is contacted", async t => {
  const requests = fixtures(t);
  const run = await runFailure("missing-key");
  assert.match(run.message, /provider key is required/);
  assert.ok(!requests.some(url => url.includes("provider.invalid")));
  assert.ok(!run.trace.some(event => event.kind === "model_call"));
});

test("a confirmed write with a lost reply issues one unknown receipt and never retries", async t => {
  fixtures(t);
  const review = [];
  const cancelled = await runFailure("unknown", { confirm: async () => false });
  assert.equal(cancelled.writes, 0);
  const run = await runFailure("unknown", { confirm: async items => { review.push(...items); return true; } });
  assert.equal(review.length, 1);
  assert.equal(review[0].effect, "irreversible");
  assert.equal(review[0].origin, deskOrigin);
  assert.deepEqual(review[0].arguments, { marker: "temporary demo marker" });
  assert.equal(run.writes, 1);
  assert.equal(run.receipt.status, "unknown");
  assert.match(run.message, /timed out; outcome unknown/);
});

test("max_steps returns an empty runtime answer and the page supplies a visible message", async t => {
  fixtures(t);
  const run = await runFailure("steps");
  assert.equal(run.result.text, "");
  assert.equal(run.modelCalls, 4);
  assert.match(run.message, /stopped before giving an answer/);
});
