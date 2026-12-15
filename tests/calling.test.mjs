import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { callingExamples } from "../tools/calling-examples.mjs";
import { renderCalling } from "../tools/build-sites.mjs";
import { deskNetwork, deskOrigin } from "../tools/site-origins.mjs";
import { staticHeaders } from "../tools/static-headers.mjs";

const site = new URL("../desk/", import.meta.url);

test("every public module dependency permits cross-origin imports", async () => {
  const headers = staticHeaders(await readFile(new URL("_headers", site), "utf8"));
  const visited = new Set();
  async function walk(url) {
    if (visited.has(url.href)) return;
    visited.add(url.href);
    assert.ok(url.href.startsWith(site.href), "The public module must ship its dependencies");
    const resource = `/${url.href.slice(site.href.length)}`;
    assert.equal(headers(resource)["access-control-allow-origin"], "*", resource);
    const source = await readFile(url, "utf8");
    const references = source.matchAll(/^\s*(?:import\s+(?:[^"';]+?\s+from\s+)?|export\s+(?:\{[^}]*\}|\*(?:\s+as\s+\w+)?)\s+from\s+)["']([^"']+)["']/gm);
    assert.doesNotMatch(source, /\bimport\s*\(/, "Declare public dependencies statically");
    for (const [, relative] of references) await walk(new URL(relative, url));
  }
  await walk(new URL("out-of-how-many.js", site));
  assert.ok(visited.has(new URL("assets/engine/normal.js", site).href), "The walk must reach transitive imports");
  assert.ok(visited.has(new URL("assets/best-score.js", site).href));
});

test("module imports and checks counts without DOM, storage or network", async t => {
  for (const field of ["document", "window", "localStorage", "fetch"]) {
    const original = Object.getOwnPropertyDescriptor(globalThis, field);
    Object.defineProperty(globalThis, field, { configurable: true, get: () => assert.fail(`Accessed ${field}`) });
    t.after(() => original ? Object.defineProperty(globalThis, field, original) : delete globalThis[field]);
  }
  const api = await import("../desk/out-of-how-many.js");
  assert.deepEqual(Object.keys(api), ["bestOfN", "bestScore", "checkSummary", "checkTrials", "parseOptimizerEpochs", "parseTrialCsv", "version"]);
  assert.match(api.version, /^\d+\.\d+\.\d+$/);
  assert.equal(api.bestScore({ best_correct: 39, average_correct: 32.5, questions: 50, tries: 12 }).ok, true);
  assert.equal(api.parseTrialCsv("a,b\n0.1,0.2\n0.3,0.4").ok, true);
});

test("caller guide examples match the generated source and declare a runnable caller", async () => {
  const { guide, network, manifest, links, trading, scores } = await callingExamples();
  assert.equal(guide, await renderCalling());
  assert.ok(guide.trimEnd().split("\n").length <= 120);
  assert.deepEqual(network.tools[0].tools, [deskNetwork]);
  assert.equal(network.link_labels[deskNetwork], "Trial desk");
  assert.deepEqual(manifest.allowed_peers, [deskOrigin]);
  assert.equal(manifest.peer_policy.mode, "closed");
  assert.equal(manifest.networks[0].front_man, network.tools[0].name);
  assert.deepEqual(links, { version: 1, networks: { [manifest.networks[0].name]: {} } });
  for (const prompt of [trading, scores]) assert.ok(prompt.length <= 140 && !prompt.includes("\n"));
});
