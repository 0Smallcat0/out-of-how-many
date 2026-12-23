import { checkUrls } from "../tools/agent-pages.mjs";
import { runRead } from "../desk/assets/run-read.js";

const headers = {
  "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store", "Content-Type": "application/json",
  "X-Content-Type-Options": "nosniff",
};

function json(value, status = 200, extra = {}) {
  return new Response(value === null ? null : `${JSON.stringify(value, null, 1)}\n`, { status, headers: { ...headers, ...extra } });
}

/** One read as a plain address: /check?skill=best_score&best_correct=39&... */
export function onRequest({ request }) {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return json(null, 204, { "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS" });
  if (!["GET", "HEAD"].includes(request.method)) {
    return json({ ok: false, field: "method", reason: "Use GET. For JSON-RPC, post to /a2a." }, 405, { Allow: "GET, HEAD, OPTIONS" });
  }
  const examples = checkUrls(url.origin);
  const { skill, ...values } = Object.fromEntries(url.searchParams);
  if (skill === undefined) return json({ ok: false, field: "skill", reason: "Add a skill and its figures to the address.", examples }, 400);
  for (const name of new Set(url.searchParams.keys())) {
    if (url.searchParams.getAll(name).length > 1) return json({ ok: false, field: name, reason: `Give ${name} once.` }, 400);
  }
  const args = Object.fromEntries(Object.entries(values).map(([name, text]) =>
    [name, /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text.trim()) ? Number(text) : text]));
  const result = runRead({ skill, args });
  return result.ok ? json(result) : json({ ...result, example: examples[skill] ?? examples }, 400);
}
