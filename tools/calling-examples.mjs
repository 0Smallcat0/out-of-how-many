import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseHocon } from "../desk/runtime/hocon.js";

export async function callingExamples() {
  const guide = await readFile(new URL("../desk/CALLING.md", import.meta.url), "utf8");
  const blocks = [...guide.matchAll(/^```(\w+)\r?\n([\s\S]*?)^```\s*$/gm)];
  assert.equal((guide.match(/^```/gm) ?? []).length, blocks.length * 2, "Each fence must be extracted");
  assert.deepEqual(blocks.map(block => block[1]), ["hocon", "json", "json", "text", "text", "js", "js", "sh"],
    "Every example must be assigned to a runner");
  const [hocon, manifest, links, trading, scores, bridge, module, curl] = blocks.map(block => block[2].trim());
  return { guide, hocon, network: parseHocon(hocon), manifest: JSON.parse(manifest), links: JSON.parse(links), trading, scores, bridge, module, curl };
}
