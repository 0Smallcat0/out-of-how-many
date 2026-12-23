import { version } from "../desk/out-of-how-many.js";
import { readTools } from "../desk/assets/run-read.js";

export const current = "2026-07-28";
export const legacy = ["2025-11-25", "2025-06-18", "2025-03-26"];
export const supportedVersions = [current, ...legacy];
export const serverInfo = { name: "out-of-how-many", title: "Out of How Many?", version };
export const capabilities = { tools: {} };

export function mcpCard(origin) {
  return {
    serverInfo, supportedVersions, capabilities,
    description: "Four read-only checks on public figures. No account, key, uploads or session required.",
    remotes: [{ type: "streamable-http", url: origin + "/mcp" }],
    tools: readTools,
  };
}
