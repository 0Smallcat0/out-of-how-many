import { spawnSync } from "node:child_process";
import { cp, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseHocon } from "../desk/runtime/hocon.js";
import { deskNetwork, deskOrigin } from "./site-origins.mjs";
import { shelfSamples } from "./shelf-samples.mjs";

const root = new URL("../", import.meta.url);
const skill = new URL("../upstream/skills/agentify-website/", root);
const check = process.argv.includes("--check");
const read = async url => (await readFile(url, "utf8")).replaceAll("\r\n", "\n");
const fromRoot = path => new URL(path, root);

async function output(path, content) {
  const file = fromRoot(path);
  if (check) {
    if (await read(file) !== content) throw new Error(`${path} is stale.`);
  } else await writeFile(file, content);
}

const template = parseHocon(await read(new URL("templates/network.hocon", skill)));
const rules = template.commondefs.replacement_strings.partner_rules
  .replace("website_<read_action>", "website_read_desk_link");
const source = await read(fromRoot("tools/strategy_shelf.hocon.in"));
await output("shelf/strategy_shelf.hocon", source.replaceAll("@DESK_NETWORK@", deskNetwork)
  .replace("@CRUSE_RULES@", template.commondefs.replacement_strings.cruse_rules).replace("@PARTNER_RULES@", rules));

const manifest = JSON.parse(await read(fromRoot("shelf/agent-manifest.json")));
manifest.allowed_peers = [deskOrigin];
await output("shelf/agent-manifest.json", `${JSON.stringify(manifest, null, 2)}\n`);
await output("shelf/samples.json", `${JSON.stringify(await shelfSamples(), null, 2)}\n`);
if (!check && !process.argv.includes("--keep-runtime")) {
  await cp(fromRoot("desk/runtime/"), fromRoot("shelf/runtime/"), { recursive: true });
}

const build = spawnSync(process.execPath, [
  fileURLToPath(new URL("scripts/build_network.mjs", skill)),
  "shelf/strategy_shelf.hocon", "--manifest", "shelf/agent-manifest.json", "--runtime", "desk/runtime",
  ...(check ? ["--check"] : []),
], { cwd: fileURLToPath(root), stdio: "inherit", windowsHide: true });
process.exitCode = build.status ?? 1;
