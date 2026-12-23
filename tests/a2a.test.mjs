import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { AgentCard } from "@a2a-js/sdk";
import { parseLegacyAgentCard } from "@a2a-js/sdk/compat/v0_3/client";
import { summaryReads } from "../desk/assets/summary-reads.js";
import { registerActions } from "../desk/bridge/bridge-actions.js";
import { version } from "../desk/out-of-how-many.js";
import { onRequest } from "../functions/a2a.js";
import { agentCard } from "../tools/a2a-card.mjs";
import { buildSites } from "../tools/build-sites.mjs";
import { callingExamples } from "../tools/calling-examples.mjs";
import { deskOrigin, shelfOrigin } from "../tools/site-origins.mjs";

const bridge = new Map();
registerActions({ register: action => bridge.set(action.name, action) });
const card = agentCard(deskOrigin);
const score = { best_correct: 39, average_correct: 32.5, questions: 50, tries: 12 };
const gate = { skill: "explain_gate", args: { gate: 5 } };

async function http(method, body, headers = {}, status = 200) {
  const request = new Request(deskOrigin + "/a2a", { method, body, headers });
  const response = await onRequest({ request });
  assert.equal(response.status, status);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("content-type"), "application/json");
  return response;
}

async function post(body, version) {
  const headers = { "Content-Type": "application/json; charset=utf-8" };
  if (version !== undefined) headers["A2A-Version"] = version;
  return (await http("POST", typeof body === "string" ? body : JSON.stringify(body), headers)).json();
}

async function send(parts, legacy = false, configuration, version) {
  const message = { messageId: "in", contextId: "ctx", role: legacy ? "user" : "ROLE_USER", parts };
  if (legacy) {
    message.kind = "message";
    message.parts = parts?.map(part => ({ kind: "data" in part ? "data" : "text", ...part }));
  }
  const method = legacy ? "message/send" : "SendMessage";
  const reply = await post({ jsonrpc: "2.0", id: "a", method, params: { message, configuration } }, version);
  assert.equal(reply.id, "a");
  assert.equal(reply.jsonrpc, "2.0");
  assert.equal(reply.error, undefined);
  const result = legacy ? reply.result : reply.result.message;
  assert.equal(result.role, legacy ? "agent" : "ROLE_AGENT");
  assert.equal(result.kind, legacy ? "message" : undefined);
  assert.equal(result.contextId, "ctx");
  assert.ok(result.messageId && result.messageId !== "in");
  assert.equal(result.taskId, undefined);
  for (const part of result.parts) {
    if (legacy) assert.equal(part.kind, "data" in part ? "data" : "text");
    else {
      assert.ok(!("kind" in part));
      if ("data" in part) assert.equal(part.mediaType, "application/json");
    }
  }
  return result;
}

async function check(skill, args, legacy = false) {
  const { parts } = await send([{ data: { skill, args } }], legacy);
  assert.equal(parts.length, 2);
  assert.equal(parts[1].text, skill + " result attached as JSON.");
  assert.deepEqual(parts[0].data, summaryReads[skill].execute(args));
  assert.deepEqual(parts[0].data, bridge.get(skill).execute(args));
  return parts[0].data;
}

for (const legacy of [false, true]) {
  const protocol = legacy ? "0.3" : "1.0";
  test(protocol + " returns computed scores, gates and trading checks with bridge parity", async () => {
    const result = await check("best_score", score, legacy);
    assert.equal(result.chance, 0.34163232037738167);
    assert.equal(result.expected_best, 37.866142035864314);
    assert.notEqual((await check("best_score", { ...score, tries: 2 }, legacy)).chance, result.chance);
    const five = await check("explain_gate", gate.args, legacy);
    assert.equal(five.outside_page[0].next, "Reserve one untouched holdout and evaluate it once.");
    assert.notEqual((await check("explain_gate", { gate: 6 }, legacy)).explanation, five.explanation);
    for (const observed of [2, 2.5]) {
      for (const trials of [2, 12]) await check("best_of_n", { observed, trials }, legacy);
    }
    const trading = { observed_sharpe: 0.0203023, trial_sharpe_variance: 0.00119811, observations: 183,
      effective_trials: 8, skewness: -11.2039, kurtosis: 144.851, nonzero_observations: 14 };
    assert.equal((await check("check_summary", trading, legacy)).ok, true);
  });

  test(protocol + " accepts whole JSON text, prefers data, negotiates text and helps with prose", async () => {
    const input = { text: "  " + JSON.stringify(gate) + "  " };
    const result = await send([input], legacy, undefined, protocol);
    const expected = summaryReads.explain_gate.execute(gate.args);
    assert.deepEqual(result.parts[0].data, expected);
    const text = await send([{ text: "Hello" }, { data: gate }, { data: {} }], legacy,
      { acceptedOutputModes: ["text/plain"] }, "");
    assert.notEqual(text.messageId, result.messageId);
    assert.equal(text.parts.length, 1);
    assert.equal(text.parts[0].text, JSON.stringify(expected));
    const help = await send([{ text: "Hello 5" }], legacy);
    assert.equal(help.parts.length, 1);
    for (const item of card.skills) assert.ok(help.parts[0].text.includes(item.examples[0]));
    assert.ok(help.parts[0].text.includes(card.documentationUrl));
  });

  test(protocol + " refuses invalid calls in normal Messages", async () => {
    for (const skill of ["commit_trial", "__proto__", "constructor", "unknown"]) {
      const { parts } = await send([{ data: { skill, args: {} } }], legacy);
      assert.deepEqual(parts[0].data, { ok: false, field: "skill", reason: "Choose a skill from the agent card." });
    }
    for (const parts of [undefined, []]) {
      const [part] = (await send(parts, legacy)).parts;
      assert.deepEqual(part.data, { ok: false, field: "parts", reason: "Send a data or text part." });
    }
    for (const [skill, args] of [["best_score", { ...score, best_correct: 51 }], ["explain_gate", { gate: 10 }],
      ["explain_gate", { gate: 1.1 }], ["explain_gate", { gate: 5, extra: 1 }], ["explain_gate", {}],
      ["explain_gate", { gate: "5" }], ["best_of_n", { observed: 2, trials: 0 }], ["best_of_n", null]]) {
      const result = (await send([{ data: { skill, args } }], legacy)).parts[0].data;
      assert.equal(result.ok, false);
      assert.deepEqual(result, bridge.get(skill).execute(args));
    }
    const large = { ...score, questions: 10001 };
    assert.equal(bridge.get("best_score").execute(large).ok, true);
    const limited = (await send([{ data: { skill: "best_score", args: large } }], legacy)).parts[0].data;
    assert.equal(limited.ok, false);
    assert.equal(limited.field, "questions");
    assert.equal((await check("best_score", { ...score, questions: 10000 }, legacy)).ok, true);
  });
}

test("HTTP status, preflight and byte limit apply independently of the size header", async () => {
  const options = await http("OPTIONS", undefined, {}, 204);
  assert.equal(options.headers.get("access-control-allow-methods"), "POST, OPTIONS");
  assert.equal(options.headers.get("access-control-allow-headers"), "Content-Type, A2A-Version, A2A-Extensions");
  assert.equal(options.headers.get("access-control-max-age"), "86400");
  assert.equal(await options.text(), "");
  for (const method of ["GET", "PUT"]) {
    const response = await http(method, undefined, {}, 405);
    assert.equal(response.headers.get("allow"), "POST, OPTIONS");
    assert.deepEqual(await response.json(), { card: deskOrigin + "/.well-known/agent-card.json" });
  }
  await http("POST", "{}", { "Content-Type": "text/plain" }, 415);
  const headers = { "Content-Type": "application/a2a+json", "Content-Length": "1" };
  const body = JSON.stringify("é".repeat(8191));
  assert.equal((await (await http("POST", body, headers)).json()).error.code, -32600);
  await http("POST", body + " ", headers, 413);
});

test("protocol errors preserve the request id and bypass unsupported streams", async () => {
  const malformed = await post("{");
  assert.equal(malformed.error.code, -32700);
  assert.equal(malformed.id, null);
  for (const body of [{ method: "GetTask" }, { jsonrpc: "2.0" }, null]) {
    assert.equal((await post(body)).error.code, -32600);
  }
  for (const [method, code, header] of [["Unknown", -32601], ["unknown/action", -32601],
    ["GetTask", -32001], ["CancelTask", -32001], ["SendMessage", -32009, "9.9"],
    ["SendStreamingMessage", -32004], ["SubscribeToTask", -32004], ["message/stream", -32004],
    ["tasks/resubscribe", -32004]]) {
    const reply = await post({ jsonrpc: "2.0", id: 9, method, params: { id: "absent" } }, header);
    assert.equal(reply.id, 9);
    assert.equal(reply.error.code, code, method);
  }
});

// A2A discovery checks from projnanda/nanda-index-v2, 7d6b466, cardValidation.ts:11-48.
function discoveryFieldIssues(body) {
  const object = value => typeof value === "object" && value !== null && !Array.isArray(value);
  const text = value => typeof value === "string" && value.trim().length > 0;
  const strings = value => Array.isArray(value) && value.length > 0 && value.every(text);
  const bindings = new Set(["JSONRPC", "GRPC", "HTTP+JSON"]);
  function validUrl(value, http) {
    const url = typeof value === "string" && URL.parse(value);
    return url && !url.username && !url.password && (!http || ["https:", "http:"].includes(url.protocol));
  }
  if (!object(body)) return ["body"];
  const issues = ["name", "description", "version"].filter(field => !text(body[field]));
  const interfaces = body.supportedInterfaces;
  if (interfaces === undefined) {
    if (!validUrl(body.url, true)) issues.push("url");
  } else if (!Array.isArray(interfaces) || !interfaces.length || !interfaces.every(item =>
    object(item) && text(item.protocolBinding) && text(item.protocolVersion) &&
    validUrl(item.url, bindings.has(item.protocolBinding)))) issues.push("supportedInterfaces");
  if (!object(body.capabilities)) issues.push("capabilities");
  for (const field of ["defaultInputModes", "defaultOutputModes"]) if (!strings(body[field])) issues.push(field);
  if (!Array.isArray(body.skills) || !body.skills.every(item => object(item) && text(item.id) &&
    text(item.name) && text(item.description) && Array.isArray(item.tags) && item.tags.every(text))) issues.push("skills");
  return issues;
}

test("built card and routes agree with discovery, both SDK parsers and the caller guide", async t => {
  const output = await mkdtemp(path.join(await realpath(tmpdir()), "agent-card-"));
  t.after(() => rm(output, { recursive: true, force: true }));
  await buildSites({ desk: deskOrigin, shelf: shelfOrigin }, output);
  const read = async file => JSON.parse(await readFile(path.join(output, "desk", file), "utf8"));
  assert.deepEqual(await read("_routes.json"), { version: 1, include: ["/a2a", "/check", "/mcp"], exclude: [] });
  assert.deepEqual(await read(".well-known/agent-card.json"), card);
  assert.deepEqual(discoveryFieldIssues(card), []);
  assert.deepEqual(discoveryFieldIssues({ ...card, supportedInterfaces: [] }), ["supportedInterfaces"]);
  assert.deepEqual(discoveryFieldIssues({ ...card, supportedInterfaces: undefined }), []);
  assert.equal(card.version, version);
  assert.equal(card.name, "Out of How Many?");
  assert.equal(card.protocolVersion, "0.3.0");
  assert.equal(card.preferredTransport, "JSONRPC");
  assert.equal(parseLegacyAgentCard(card).supportedInterfaces[0].url, deskOrigin + "/a2a");
  assert.deepEqual(AgentCard.fromJSON(card).supportedInterfaces.map(item => item.protocolVersion), ["1.0", "0.3"]);
  assert.deepEqual(card.skills.map(item => item.id).sort(), Object.keys(summaryReads).sort());
  const { guide, curl } = await callingExamples();
  for (const { id, description, examples } of card.skills) {
    assert.equal(description, summaryReads[id].description);
    assert.equal(examples.length, 1);
    assert.ok(guide.includes(examples[0]));
    const { skill, args } = JSON.parse(examples[0]);
    assert.equal(skill, id);
    assert.ok((await check(skill, args)).ok);
  }
  const calls = curl.split("\n");
  assert.equal(calls.length, 2);
  for (const line of calls) {
    const rpc = JSON.parse(line.match(/-d '(.+)'$/)[1]);
    const { skill, args } = rpc.params.message.parts[0].data;
    const { result } = await post(rpc, line.match(/A2A-Version: ([\d.]+)/)?.[1]);
    assert.deepEqual((result.message ?? result).parts[0].data, summaryReads[skill].execute(args));
  }
});
