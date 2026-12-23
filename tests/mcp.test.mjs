import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { registerReadTools } from "../desk/assets/webmcp.js";
import { onRequest as check } from "../functions/check.js";
import { onRequest } from "../functions/mcp.js";
import { agentCard } from "../tools/a2a-card.mjs";
import { checkUrls, deskText } from "../tools/agent-pages.mjs";
import { deskOrigin, shelfOrigin } from "../tools/site-origins.mjs";

const current = "2026-07-28";
const examples = agentCard(deskOrigin).skills.map(skill => JSON.parse(skill.examples[0]));
const score = examples.find(item => item.skill === "best_score").args;
const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };

async function post(body, extra = {}, status = 200) {
  const request = new Request(deskOrigin + "/mcp", {
    method: "POST", headers: { ...headers, ...extra },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  const response = await onRequest({ request });
  assert.equal(response.status, status);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.has("mcp-session-id"), false);
  if (status === 202) return response.text();
  return response.json();
}

function modern(method, params = {}, extra = {}, status = 200, version = current) {
  const _meta = {
    "io.modelcontextprotocol/protocolVersion": version, "io.modelcontextprotocol/clientCapabilities": {},
  };
  return post({ jsonrpc: "2.0", id: 0, method, params: { _meta, ...params } }, {
    "MCP-Protocol-Version": version, "Mcp-Method": method,
    ...(params.name ? { "Mcp-Name": params.name } : {}), ...extra,
  }, status);
}

test("stateless discovery applies the current version and rejects mismatched metadata", async () => {
  const discovery = await modern("server/discover");
  assert.equal(discovery.id, 0);
  assert.equal(discovery.result.resultType, "complete");
  assert.equal(discovery.result._meta["io.modelcontextprotocol/serverInfo"].name, "out-of-how-many");
  assert.deepEqual(discovery.result.capabilities, { tools: {} });
  assert.ok(discovery.result.supportedVersions.includes(current));
  const unknown = await modern("ping", {}, {}, 400, "2099-12-31");
  assert.equal(unknown.error.code, -32022);
  assert.deepEqual(unknown.error.data.supported, discovery.result.supportedVersions);
  assert.equal((await modern("ping", { _meta: {} }, {}, 400)).error.code, -32602);
  for (const extra of [{ "Mcp-Method": "ping" }, { "Mcp-Name": "best_of_n" }, { "MCP-Protocol-Version": "2025-11-25" }]) {
    assert.equal((await modern("tools/call", { name: "best_score" }, extra, 400)).error.code, -32020);
  }
  assert.equal((await modern("nothing", {}, {}, 404)).error.code, -32601);
});

test("initialization negotiates only handshake revisions and notifications get an empty 202", async () => {
  for (const protocolVersion of ["2025-03-26", "2025-06-18", "2025-11-25", "unknown"]) {
    const params = { protocolVersion, clientInfo: { name: "test", version: "1" }, capabilities: {} };
    const { result } = await post({ jsonrpc: "2.0", id: "init", method: "initialize", params });
    assert.equal(result.protocolVersion, protocolVersion === "unknown" ? "2025-11-25" : protocolVersion);
    assert.deepEqual(result.capabilities, { tools: {} });
    const version = { "MCP-Protocol-Version": result.protocolVersion };
    assert.equal(await post({ jsonrpc: "2.0", method: "notifications/initialized" }, version, 202), "");
    const ping = { jsonrpc: "2.0", id: "hi", method: "ping" };
    assert.deepEqual(await post(ping, version), { jsonrpc: "2.0", id: "hi", result: {} });
  }
});

test("MCP only accepts bounded JSON posts and handles browser preflight", async () => {
  const send = method => onRequest({ request: new Request(deskOrigin + "/mcp", { method, headers: { Origin: shelfOrigin } }) });
  const options = await send("OPTIONS");
  assert.equal(options.status, 204);
  assert.equal(options.headers.get("access-control-allow-origin"), "*");
  assert.match(options.headers.get("access-control-allow-headers"), /MCP-Protocol-Version, Mcp-Method, Mcp-Name/i);
  const get = await send("GET");
  assert.equal(get.status, 405);
  assert.equal(get.headers.get("allow"), "POST, OPTIONS");
  await post("{}", { "Content-Type": "text/plain" }, 415);
  await post("x".repeat(16385), {}, 413);
  assert.equal((await post("{", {}, 400)).error.code, -32700);
  for (const body of [[], null, { jsonrpc: "2.0", method: "ping", id: null }]) {
    assert.equal((await post(body, {}, 400)).error.code, -32600);
  }
  for (const origin of ["null", "https://example.org/path", "file:///"]) {
    const request = new Request(deskOrigin + "/mcp", { method: "POST", headers: { Origin: origin } });
    assert.equal((await onRequest({ request })).status, 403);
  }
});

test("every listed read matches GET and both WebMCP shapes, including verdict and limitations", async () => {
  const { tools } = (await modern("tools/list")).result;
  assert.deepEqual(tools.map(tool => tool.name), ["check_summary", "best_of_n", "best_score", "explain_gate"]);
  assert.equal(tools.find(t => t.name === "best_score").inputSchema.properties.questions.maximum, 10000);
  const urls = checkUrls(deskOrigin);
  const registered = [];
  const context = { registerTool(tool) { registered.push(tool); } };
  await registerReadTools({});
  await registerReadTools({ document: { modelContext: {} } });
  assert.equal(registered.length, 0);
  for (const browser of [{ toolManager: context, document: { modelContext: context } },
    { document: { modelContext: context } }, { navigator: { modelContext: context } }]) {
    registered.length = 0;
    await registerReadTools(browser);
    assert.deepEqual(registered.map(t => t.name), tools.map(t => t.name));
    for (const { skill, args } of examples) {
      const expected = await (await check({ request: new Request(urls[skill]) })).json();
      assert.equal(expected.ok, true);
      assert.ok(expected.verdict && expected.assumes);
      const { result } = await modern("tools/call", { name: skill, arguments: args });
      assert.equal(result.isError, false);
      assert.deepEqual(result.structuredContent, expected);
      assert.deepEqual(JSON.parse(result.content[0].text), expected);
      const tool = registered.find(t => t.name === skill);
      const spec = tools.find(t => t.name === skill);
      const props = browser.toolManager ? tool.naturalLanguageProperties : tool;
      assert.ok(spec.annotations.readOnlyHint && props.annotations.readOnlyHint);
      assert.equal(props.outputSchema.type, "object");
      assert.deepEqual(props.inputSchema, spec.inputSchema);
      assert.deepEqual(await tool.execute(args), expected);
    }
  }
  const best = registered.find(t => t.name === "best_score");
  assert.equal((await best.execute({ ...score, best_correct: 50 })).verdict, "Luck rarely does this");
  assert.match((await best.execute({ ...score, tries: 0 })).reason, /1000000/);
});

test("refusals distinguish unknown tools from correctable figures and publish the actual limits", async () => {
  for (const name of ["commit_trial", "constructor", "__proto__"]) {
    assert.equal((await modern("tools/call", { name }, {}, 400)).error.code, -32602);
  }
  for (const tries of [0, -3, 12.5, "twelve", 10000000, undefined]) {
    const { result } = await modern("tools/call", { name: "best_score", arguments: { ...score, tries } });
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.field, "tries");
    assert.match(result.structuredContent.reason, /whole number, at least 1, at most 1000000/);
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  }
  const url = new URL(checkUrls(deskOrigin).best_score);
  url.searchParams.set("questions", "50000000");
  const response = await check({ request: new Request(url) });
  assert.equal(response.status, 400);
  assert.match((await response.json()).reason, /^This service accepts up to 10000 questions/);
  const guide = deskText(deskOrigin, shelfOrigin);
  assert.match(guide, /effective_trials.*1 to 1000000/);
  assert.match(guide, /questions.*1 to 10000\./);
});

test("the README curl and recorded reply agree with the callable score tool", async () => {
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
  const section = readme.split("## Call it as a tool")[1].split("## Use it")[0];
  const rpc = JSON.parse(section.match(/-d '(.+)'/)[1]);
  const extra = Object.fromEntries([...section.matchAll(/-H '([^:]+): ([^']+)'/g)].map(m => m.slice(1)));
  assert.equal(extra["MCP-Protocol-Version"], current);
  assert.equal(rpc.method, "tools/call");
  const actual = await post(rpc, extra);
  const recorded = JSON.parse(section.split("```json")[1].split("```")[0]);
  assert.deepEqual(JSON.parse(recorded.result.content[0].text), recorded.result.structuredContent);
  const answer = recorded.result.structuredContent;
  // Wrangler's math library differs from Node in the last bits of the binomial tail.
  assert.ok(Math.abs(answer.chance - actual.result.structuredContent.chance) < 1e-14);
  answer.chance = actual.result.structuredContent.chance;
  recorded.result.content[0].text = JSON.stringify(answer);
  assert.deepEqual(recorded, actual);
});
