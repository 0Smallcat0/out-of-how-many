import assert from "node:assert/strict";
import { test } from "node:test";
import { summaryReads } from "../desk/assets/summary-reads.js";
import { bestScore } from "../desk/out-of-how-many.js";
import { onRequest as a2a } from "../functions/a2a.js";
import { onRequest } from "../functions/check.js";
import { checkUrls, deskText, shelfText } from "../tools/agent-pages.mjs";
import { shelfSamples } from "../tools/shelf-samples.mjs";
import { deskOrigin, shelfOrigin } from "../tools/site-origins.mjs";

async function get(query, status = 200, method = "GET") {
  const response = await onRequest({ request: new Request(`${deskOrigin}/check${query}`, { method }) });
  assert.equal(response.status, status, query);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(response.headers.get("cache-control"), "no-store");
  return method === "GET" ? response.json() : response.text();
}

test("one web address runs each read and adds the page verdict without changing the engine numbers", async () => {
  const urls = checkUrls(deskOrigin);
  assert.deepEqual(Object.keys(urls), Object.keys(summaryReads));
  for (const url of Object.values(urls)) assert.equal((await get(new URL(url).search)).ok, true, url);
  const args = { best_correct: 39, average_correct: 32.5, questions: 50, tries: 12 };
  assert.deepEqual(await get(new URL(urls.best_score).search), {
    ...bestScore(args), verdict: "Luck can explain this",
    assumes: "This treats the tries as independent. Tries on the same questions can move together, so the check can make a lucky high score look more likely.",
  });
  assert.equal((await get("?skill=best_of_n&observed=-1e-1&trials=3")).ok, true);
});

test("a bad address names the figure to correct and gives a working one", async () => {
  const cases = [
    ["", "skill"], ["?skill=commit_trial", "skill"], ["?skill=constructor", "skill"],
    ["?skill=best_score&best_correct=64&average_correct=40&questions=60&tries=10", "best_correct"],
    ["?skill=best_score&best_correct=many&average_correct=40&questions=60&tries=10", "best_correct"],
    ["?skill=best_score&best_correct=50&average_correct=40&questions=60&tries=10&tries=2", "tries"],
    ["?skill=best_score&best_correct=5&average_correct=4&questions=20000&tries=2", "questions"],
    ["?skill=best_score&best_correct=&average_correct=4&questions=20&tries=2", "best_correct"],
  ];
  for (const [query, field] of cases) {
    const reply = await get(query, 400);
    assert.equal(reply.ok, false, query);
    assert.equal(reply.field, field, query);
    assert.ok(reply.reason, query);
  }
  assert.match((await get("?skill=best_score&best_correct=64&average_correct=40&questions=60&tries=10", 400)).example, /\/check\?skill=best_score&/);
  assert.equal(await get("", 400, "HEAD").then(text => typeof text), "string");
  assert.match(await get("", 405, "POST"), /Use GET/);
});

test("a broken JSON-RPC body points to the plain address", async () => {
  const response = await a2a({ request: new Request(`${deskOrigin}/a2a`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: '{"jsonrpc":"2.0"',
  }) });
  const { error } = await response.json();
  assert.equal(error.code, -32700);
  assert.equal(error.data.example, checkUrls(deskOrigin).best_score);
});

test("both llms.txt pages carry working addresses and the shelf's shipped figures", async () => {
  const desk = deskText(deskOrigin, shelfOrigin);
  for (const url of Object.values(checkUrls(deskOrigin))) assert.ok(desk.includes(url));
  const samples = await shelfSamples();
  const shelf = shelfText(deskOrigin, shelfOrigin, samples);
  for (const sample of Object.values(samples)) {
    assert.ok(shelf.includes(`best of ${sample.effective_trials} tries over ${sample.observations} periods`));
  }
  assert.ok(shelf.includes(checkUrls(deskOrigin).check_summary) && shelf.includes(`${deskOrigin}/llms.txt`));
});
