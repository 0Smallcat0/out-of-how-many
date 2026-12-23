import { capabilities, current, legacy, serverInfo, supportedVersions } from "../tools/mcp-card.mjs";
import { readTools, runRead } from "../desk/assets/run-read.js";
import { limit, readBody } from "../tools/read-body.mjs";

const headers = {
  "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store", "Content-Type": "application/json",
  "X-Content-Type-Options": "nosniff",
};
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);

function reply(body, status = 200, extra = {}) {
  return new Response(body === null ? null : JSON.stringify(body), { status, headers: { ...headers, ...extra } });
}

// Public, credential-free reads allow secure browser origins. Keep local development on loopback.
function validOrigin(origin) {
  if (origin === null) return true;
  try {
    const url = new URL(origin);
    return url.origin === origin && (url.protocol === "https:" ||
      (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)));
  } catch {
    return false;
  }
}

function headerName(value) {
  const encoded = value?.match(/^=\?base64\?(.+)\?=$/);
  if (!encoded) return value;
  try {
    const bytes = Uint8Array.from(atob(encoded[1]), char => char.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function dispatch({ id, method, params = {} }, http) {
  const error = (code, message, status = 400, data) =>
    reply({ jsonrpc: "2.0", id, error: { code, message, data } }, status);
  if (!object(params)) return error(-32602, "Expected an object for params.");
  const version = http.get("MCP-Protocol-Version");
  const meta = params._meta;
  const declared = meta?.["io.modelcontextprotocol/protocolVersion"];
  const modern = version === current || declared !== undefined || method === "server/discover";
  if (modern) {
    if (typeof declared !== "string" || !object(meta?.["io.modelcontextprotocol/clientCapabilities"])) {
      return error(-32602, "Include protocolVersion and clientCapabilities in params._meta.");
    }
    const name = method === "resources/read" ? params.uri : params.name;
    if (version !== declared || http.get("Mcp-Method") !== method ||
        (["tools/call", "resources/read", "prompts/get"].includes(method) &&
          (typeof name !== "string" || headerName(http.get("Mcp-Name")) !== name))) {
      return error(-32020, "MCP headers do not match request.");
    }
  }
  // A missing version header with no modern metadata selects the March 2025 binding.
  if (modern ? version !== current : version !== null && !legacy.includes(version)) {
    return error(-32022, "Unsupported protocol version", 400, { supported: supportedVersions, requested: version });
  }
  if (id === undefined) return reply(null, 202);
  const success = result => reply({ jsonrpc: "2.0", id, result: modern ? { resultType: "complete", ...result } : result });
  switch (method) {
    case "server/discover":
      return success({ supportedVersions, capabilities, _meta: { "io.modelcontextprotocol/serverInfo": serverInfo } });
    case "initialize":
      if (modern) return error(-32601, "Use server/discover with this protocol.", 404);
      if (typeof params.protocolVersion !== "string") return error(-32602, "Missing protocolVersion.");
      return success({
        protocolVersion: legacy.includes(params.protocolVersion) ? params.protocolVersion : legacy[0],
        serverInfo, capabilities,
      });
    case "ping":
      return success({});
    case "tools/list":
      return success({ tools: readTools });
    case "tools/call": {
      if (!readTools.some(tool => tool.name === params.name)) return error(-32602, "Unknown tool. Use tools/list.");
      if (params.arguments !== undefined && !object(params.arguments)) return error(-32602, "Expected an arguments object.");
      const answer = runRead({ skill: params.name, args: params.arguments ?? {} });
      return success({
        content: [{ type: "text", text: JSON.stringify(answer) }],
        structuredContent: answer, isError: !answer.ok,
      });
    }
    default:
      return error(-32601, "Method not found", modern ? 404 : 200);
  }
}

export async function onRequest({ request }) {
  if (!validOrigin(request.headers.get("Origin"))) return reply(null, 403);
  if (request.method === "OPTIONS") return reply(null, 204, {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, MCP-Protocol-Version, Mcp-Method, Mcp-Name",
  });
  if (request.method !== "POST") return reply(null, 405, { Allow: "POST, OPTIONS" });
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return reply({ error: "Use Content-Type: application/json." }, 415);
  }
  let rpc;
  try {
    const body = await readBody(request.body);
    if (body === null) return reply({ error: `Request exceeds ${limit} bytes.` }, 413);
    rpc = JSON.parse(body);
  } catch {
    return reply({ jsonrpc: "2.0", error: { code: -32700, message: "Parse error" } }, 400);
  }
  if (rpc?.jsonrpc !== "2.0" || typeof rpc.method !== "string" || !rpc.method ||
      ("id" in rpc && typeof rpc.id !== "string" && !Number.isInteger(rpc.id))) {
    return reply({ jsonrpc: "2.0", error: { code: -32600, message: "Invalid Request" } }, 400);
  }
  return dispatch(rpc, request.headers);
}
