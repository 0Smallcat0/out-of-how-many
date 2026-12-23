import { spawnSync } from "node:child_process";
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { summaryRequest } from "../shelf/assets/review.js";
import { shelfSamples } from "./shelf-samples.mjs";
import { configuredOrigins, deskNetwork, deskOrigin, shelfOrigin } from "./site-origins.mjs";
import { agentCard } from "./a2a-card.mjs";
import { maxScoreQuestions } from "../desk/assets/run-read.js";
import { deskText, shelfText } from "./agent-pages.mjs";
import { mcpCard } from "./mcp-card.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const builder = fileURLToPath(new URL("../../upstream/skills/agentify-website/scripts/build_network.mjs", import.meta.url));
const networks = { desk: "trial_desk", shelf: "strategy_shelf" };
const provider = "https://api.otari.ai/api/v1";

export async function renderCalling(desk = deskOrigin) {
  const template = await readFile(new URL("./CALLING.md.in", import.meta.url), "utf8");
  const { epochs } = await shelfSamples();
  const examples = Object.fromEntries(agentCard(desk).skills.map(skill => [skill.id, skill.examples[0]]));
  return template.replace(/@EXAMPLE_(\w+)@/g, (_, id) => examples[id])
    .replace("@MAX_QUESTIONS@", String(maxScoreQuestions)).replaceAll("@DESK_NETWORK@", deskNetwork.replace(deskOrigin, desk))
    .replaceAll("@DESK_ORIGIN@", desk).replace("@TRADING_REQUEST@", summaryRequest(epochs));
}

export async function auditOrigins(folder, ownOrigins) {
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    const file = path.join(entry.parentPath, entry.name);
    const relative = path.relative(folder, file);
    if (relative.split(path.sep)[0] === "runtime" || !entry.isFile()) continue;
    let text = await readFile(file, "utf8");
    // SVG's XML namespace is an identifier. Only the two BYOK fields in the
    // top manifest may name the published provider, which is separate from peers.
    if (file.endsWith(".svg")) text = text.replaceAll('xmlns="http://www.w3.org/2000/svg"', "");
    if (relative === "agent-manifest.json") {
      const manifest = JSON.parse(text);
      for (const key of ["base_url", "byok_router"]) {
        if (manifest.llm_router?.[key] === provider) delete manifest.llm_router[key];
      }
      text = JSON.stringify(manifest);
    }
    for (const [url] of text.matchAll(/\b(?:https?|wss?):\/\/[^\s"'<>`\\;),]+/gi)) {
      const origin = new URL(url).origin;
      if (!ownOrigins.includes(origin)) throw new Error(`${file} names an unexpected origin: ${origin}`);
    }
  }
}

async function edit(file, update) {
  const text = await readFile(file, "utf8");
  await writeFile(file, update(text));
}

async function removeOutput(directory, name) {
  const target = path.join(directory, name);
  const found = await lstat(target).catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!found) return;
  if (!found.isDirectory() || found.isSymbolicLink() || path.dirname(await realpath(target)) !== directory) {
    throw new Error(`Expected a build folder directly under ${directory}: ${target}`);
  }
  await rm(target, { recursive: true });
}

export async function buildSites(origins, output = path.resolve(root, "dist")) {
  await mkdir(output, { recursive: true });
  const directory = await realpath(output);
  if (path.resolve(output) !== directory) throw new Error(`Use a physical build directory: ${output}`);
  const staging = await mkdtemp(path.join(directory, ".build-"));
  try {
    for (const [site, network] of Object.entries(networks)) {
      const folder = path.join(staging, site);
      await cp(path.join(root, site), folder, { recursive: true });
      if (site === "shelf" && !await lstat(path.join(folder, "runtime")).catch(error => {
        if (error.code !== "ENOENT") throw error;
        return null;
      })) {
        await cp(path.join(root, "desk/runtime"), path.join(folder, "runtime"), { recursive: true });
      }
      const peer = site === "desk" ? origins.shelf : origins.desk;
      const loopbackPeer = site === "desk" ? shelfOrigin : deskOrigin;
      await edit(path.join(folder, "index.html"), text => text.replace(`'self' ${loopbackPeer}; base-uri`, `'self' ${peer}; base-uri`));
      await writeFile(path.join(folder, "404.html"),
        '<!doctype html><html lang="en"><meta charset="utf-8"><title>Not found</title><h1>Not found</h1><a href="/llms.txt">Guide for agents</a></html>\n');
      await writeFile(path.join(folder, "llms.txt"), site === "desk" ? deskText(origins.desk, origins.shelf)
        : shelfText(origins.desk, origins.shelf, await shelfSamples()));
      if (site === "shelf") {
        await edit(path.join(folder, "index.html"), text => text.replace(`href="${deskOrigin}/"`, `href="${peer}/"`));
        await edit(path.join(folder, `${network}.hocon`), text => text.replaceAll(`${deskOrigin}/trial_desk`, `${peer}/trial_desk`));
        await edit(path.join(folder, "agent-manifest.json"), text => {
          const manifest = JSON.parse(text);
          manifest.allowed_peers = [peer];
          return `${JSON.stringify(manifest, null, 2)}\n`;
        });
      } else {
        await writeFile(path.join(folder, ".well-known/agent-card.json"), JSON.stringify(agentCard(origins.desk), null, 2) + "\n");
        await edit(path.join(folder, "agent-manifest.json"), text => {
          const manifest = JSON.parse(text);
          manifest.agent_mcp.url = new URL(manifest.agent_mcp.url, origins.desk).href;
          return JSON.stringify(manifest, null, 2) + "\n";
        });
        await writeFile(path.join(folder, ".well-known/mcp.json"), JSON.stringify(mcpCard(origins.desk), null, 2) + "\n");
        await writeFile(path.join(folder, "_routes.json"), '{"version":1,"include":["/a2a","/check","/mcp"],"exclude":[]}\n');
        await writeFile(path.join(folder, "CALLING.md"), await renderCalling(origins.desk));
        // The denied-origin fixture still asks for consent and then fails the
        // closed peer policy. Use the configured shelf as its denied destination.
        await edit(path.join(folder, "diagnostics/diagnostics.network.json"), text =>
          text.replaceAll("https://blocked.invalid/denied", `${peer}/denied`));
        for (const fixture of ["diagnostics", "diagnostics/cycle"]) {
          await edit(path.join(folder, fixture, "agent-manifest.json"), text => {
            const manifest = JSON.parse(text);
            delete manifest.llm_router;
            return `${JSON.stringify(manifest, null, 2)}\n`;
          });
        }
      }
      const args = [builder, `${network}.hocon`, "--manifest", "agent-manifest.json", "--runtime", "runtime"];
      for (const flags of [[], ["--check"]]) {
        const result = spawnSync(process.execPath, [...args, ...flags], { cwd: folder, windowsHide: true, encoding: "utf8" });
        const log = `${result.stdout ?? ""}${result.stderr ?? ""}`;
        if (result.status !== 0 || /^\s*WARNING:/m.test(log)) throw new Error(log || result.error?.message);
        if (flags.length) console.log(`${site}: build_network.mjs --check passed`);
      }
      // The upstream builder requires the on-disk .html path. Pages serves the
      // same file at a clean URL and redirects the suffix, even in an iframe.
      if (new URL(origins[site]).hostname.endsWith(".pages.dev")) {
        for (const file of site === "desk" ? ["agent-manifest.json", "CALLING.md"] : ["agent-manifest.json"]) {
          await edit(path.join(folder, file), text => {
            const clean = text.replaceAll("/bridge/action-bridge.html", "/bridge/action-bridge");
            if (clean === text) throw new Error(`Missing bridge URL in ${file}`);
            return clean;
          });
        }
      }
      await auditOrigins(folder, Object.values(origins));
    }
    for (const site of Object.keys(networks)) {
      await removeOutput(directory, site);
      await rename(path.join(staging, site), path.join(directory, site));
    }
  } finally {
    await removeOutput(directory, path.basename(staging));
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.argv.includes("--write-calling")) {
    await writeFile(path.join(root, "desk/CALLING.md"), await renderCalling());
  } else {
    const origins = configuredOrigins();
    await buildSites(origins);
    console.log(`Built dist/desk for ${origins.desk} and dist/shelf for ${origins.shelf}`);
  }
}
