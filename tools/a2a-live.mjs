import assert from "node:assert/strict";
import { SendMessageRequest } from "@a2a-js/sdk";
import { ClientFactory } from "@a2a-js/sdk/client";
import { LegacyJsonRpcTransport, parseLegacyAgentCard } from "@a2a-js/sdk/compat/v0_3/client";
import { summaryReads } from "../desk/assets/summary-reads.js";

const origin = new URL(process.argv[2]).origin;
const url = new URL("/.well-known/agent-card.json", origin);
const response = await fetch(url, { redirect: "error" });
assert.equal(response.status, 200);
assert.match(response.headers.get("content-type"), /^application\/json\b/i);
const card = await response.json();
console.log("GET", url.href, JSON.stringify(card));

const modern = await new ClientFactory().createFromAgentCard(card);
const [legacy] = parseLegacyAgentCard(card).supportedInterfaces;
assert.equal(legacy.protocolBinding, "JSONRPC");
assert.equal(legacy.url, card.url);
const old = new LegacyJsonRpcTransport({ endpoint: legacy.url });
for (const [version, client] of [["1.0", modern], ["0.3", old]]) {
  assert.equal(client.protocolVersion, version);
  for (const skill of ["best_score", "explain_gate"]) {
    const data = JSON.parse(card.skills.find(item => item.id === skill).examples[0]);
    assert.equal(data.skill, skill);
    const expected = summaryReads[skill].execute(data.args);
    assert.equal(expected.ok, true);
    const request = SendMessageRequest.fromJSON({ message: {
      role: "ROLE_USER", messageId: crypto.randomUUID(), contextId: crypto.randomUUID(),
      parts: [{ data, mediaType: "application/json" }],
    } });
    console.log(version, "request", JSON.stringify(SendMessageRequest.toJSON(request)));
    const reply = await client.sendMessage(request);
    console.log(version, "response", JSON.stringify(reply));
    assert.equal(reply.contextId, request.message.contextId);
    assert.notEqual(reply.messageId, request.message.messageId);
    assert.equal(reply.parts[0].content.$case, "data");
    const actual = reply.parts[0].content.value;
    // V8 math implementations can differ by a few low bits across hosts.
    if (skill === "best_score") {
      for (const field of ["chance", "expected_best"]) {
        assert.equal(typeof actual[field], "number");
        assert.ok(Math.abs(actual[field] - expected[field]) <= 4 * Number.EPSILON * Math.abs(expected[field]), field);
        expected[field] = actual[field];
      }
    }
    assert.deepEqual(actual, expected);
  }
}
console.log("PASS: both transports returned both engine results.");
