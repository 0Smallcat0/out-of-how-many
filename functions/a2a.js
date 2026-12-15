import { AgentCard, Message, Role } from "@a2a-js/sdk";
import {
  AgentEvent, DefaultRequestHandler, InMemoryTaskStore, JsonRpcTransportHandler,
  UnauthenticatedUser, defaultServerCallContextBuilder, validateVersion,
} from "@a2a-js/sdk/server";
import { LegacyJsonRpcTransportHandler } from "@a2a-js/sdk/compat/v0_3/server";
import { summaryReads } from "../desk/assets/summary-reads.js";
import { registerActions } from "../desk/bridge/bridge-actions.js";
import { agentCard, maxScoreQuestions } from "../tools/a2a-card.mjs";

const actions = new Map();
registerActions({ register: action => actions.set(action.name, action) });
const streaming = new Set(["SendStreamingMessage", "SubscribeToTask", "message/stream", "tasks/resubscribe"]);
const limit = 16_384;

function run({ skill, args }) {
  if (typeof skill !== "string" || !Object.hasOwn(summaryReads, skill)) {
    return { ok: false, field: "skill", reason: "Choose a skill from the agent card." };
  }
  // The exact binomial calculation scales with question count.
  if (skill === "best_score" && Number.isInteger(args?.questions) && args.questions > maxScoreQuestions) {
    return { ok: false, field: "questions", reason: `A2A accepts up to ${maxScoreQuestions} questions. Use the browser module for larger checks.` };
  }
  // The bridge validates inputSchema and preserves the engine's refusal details.
  return actions.get(skill).execute(args);
}

function reply(ctx, card) {
  const parts = ctx.userMessage.parts;
  const data = parts.find(part => part.content?.$case === "data");
  let input = data?.content.value;
  if (!data) {
    const text = parts.find(part => part.content?.$case === "text")?.content.value;
    if (text !== undefined) {
      try { input = JSON.parse(text.trim()); } catch { /* Show examples for prose. */ }
      if (typeof input?.skill !== "string") {
        return [{ text: ["Send one JSON request.", ...card.skills.flatMap(skill => skill.examples),
          card.documentationUrl].join("\n") }];
      }
    }
  }
  const result = input ? run(input) : { ok: false, field: "parts", reason: "Send a data or text part." };
  const modes = ctx.request.configuration?.acceptedOutputModes ?? [];
  if (modes.includes("text/plain") && !modes.includes("application/json")) {
    return [{ text: JSON.stringify(result) }];
  }
  const label = result.field === "skill" || !input ? "Request" : input.skill;
  return [{ data: result, mediaType: "application/json" }, { text: `${label} result attached as JSON.` }];
}

function executor(card) {
  return {
    async execute(ctx, bus) {
      bus.publish(AgentEvent.message(Message.fromJSON({
        messageId: crypto.randomUUID(), contextId: ctx.contextId, role: Role.ROLE_AGENT, parts: reply(ctx, card),
      })));
      bus.finished();
    },
    async cancelTask() {},
  };
}

function json(value, status = 200, extra = {}) {
  return new Response(value === null ? null : JSON.stringify(value), { status, headers: {
    "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store", "Content-Type": "application/json", ...extra,
  } });
}

function error(id, code, message) {
  return json({ jsonrpc: "2.0", id, error: { code, message } });
}

async function readBody(body) {
  if (!body) return "";
  const reader = body.getReader();
  const bytes = new Uint8Array(limit);
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size));
    if (size + value.byteLength > limit) {
      await reader.cancel();
      return null;
    }
    bytes.set(value, size);
    size += value.byteLength;
  }
}

export async function onRequest({ request }) {
  const origin = new URL(request.url).origin;
  if (request.method === "OPTIONS") return json(null, 204, {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, A2A-Version, A2A-Extensions",
    "Access-Control-Max-Age": "86400",
  });
  if (request.method !== "POST") {
    return json({ card: `${origin}/.well-known/agent-card.json` }, 405, { Allow: "POST, OPTIONS" });
  }
  const type = request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
  if (!["application/json", "application/a2a+json"].includes(type)) return json({ error: "Expected JSON." }, 415);

  let rpc;
  try {
    const body = await readBody(request.body);
    if (body === null) return json({ error: `Request exceeds ${limit} bytes.` }, 413);
    rpc = JSON.parse(body);
  } catch {
    return error(null, -32700, "Parse error");
  }
  const id = typeof rpc?.id === "string" || Number.isInteger(rpc?.id) ? rpc.id : null;
  if (rpc?.jsonrpc !== "2.0" || typeof rpc.method !== "string" || !rpc.method || id !== (rpc.id ?? null)) {
    return error(id, -32600, "Invalid Request");
  }
  const version = request.headers.get("A2A-Version") || (/^[A-Z]/.test(rpc.method) ? "1.0" : "0.3");
  const card = AgentCard.fromJSON(agentCard(origin));
  try {
    validateVersion(version, card, "JSONRPC");
  } catch (cause) {
    return json({ jsonrpc: "2.0", id, error: JsonRpcTransportHandler.mapToJSONRPCError(cause) });
  }
  if (streaming.has(rpc.method)) return error(id, -32004, "Streaming is unavailable.");
  // Let both versions return the same refusal for an omitted parts array.
  if (rpc.method === "message/send" && rpc.params?.message && typeof rpc.params.message === "object") {
    rpc.params.message.parts ??= [];
  }
  const handler = new DefaultRequestHandler(card, new InMemoryTaskStore(), executor(card));
  const Transport = version === "1.0" ? JsonRpcTransportHandler : LegacyJsonRpcTransportHandler;
  const context = defaultServerCallContextBuilder({
    user: new UnauthenticatedUser(), headers: {}, requestedVersion: version,
  });
  return json(await new Transport(handler).handle({ params: {}, ...rpc }, context));
}
