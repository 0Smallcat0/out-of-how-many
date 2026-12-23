import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ChromeLauncher } from "../../upstream/tests/linking/chrome/chrome_launcher.mjs";
import { CdpClient } from "../../upstream/tests/linking/chrome/cdp_client.mjs";
import { LinkCallRun } from "../../upstream/tests/linking/chrome/link_call_run.mjs";
import { MockRouter } from "../../upstream/tests/linking/chrome/mock_router.mjs";
import { callingExamples } from "./calling-examples.mjs";
import { deskOrigin } from "./site-origins.mjs";
import { staticHeaders } from "./static-headers.mjs";
import { bestScore, checkSummary } from "../desk/out-of-how-many.js";
import { summaryReads } from "../desk/assets/summary-reads.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const desk = path.join(root, "desk");
const key = "sk-test-not-a-real-key";
const model = "gpt-4.1-mini";
const examples = await callingExamples();
const score = { best_correct: 39, average_correct: 32.5, questions: 50, tries: 12 };
const expected = bestScore(score);
const expectedRead = summaryReads.best_score.execute(score);
let expectedTable;
if (!process.argv.includes("--examples")) {
  const experiment = JSON.parse(await readFile(new URL("../conformance/experiment/results.json", import.meta.url), "utf8"));
  expectedTable = experiment.worlds.filter(world => world.id !== "W3")
    .map(world => ["R1", "R2", "R3"].map(rule => world.counts[rule].kept));
}
const output = path.resolve(root, process.env.M6_EVIDENCE_DIR ?? "conformance/m6");
const types = { ".js": "text/javascript", ".mjs": "text/javascript", ".html": "text/html", ".json": "application/json",
  ".md": "text/markdown", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml" };

function sameNumbers(actual, reference) {
  if (typeof reference === "number") {
    assert.equal(typeof actual, "number");
    assert.ok(Math.abs(actual - reference) <= 1e-12 * Math.max(1, Math.abs(reference)), `${actual} versus ${reference}`);
  } else if (reference && typeof reference === "object") {
    assert.deepEqual(Object.keys(actual).sort(), Object.keys(reference).sort());
    for (const field of Object.keys(reference)) sameNumbers(actual[field], reference[field]);
  } else {
    assert.equal(actual, reference);
  }
}

function gameGate() {
  if (!process.env.GAME_GATE_SCRIPT) return;
  const venv = path.join(root, ".venv", "Scripts", "python.exe");
  const gate = spawnSync(existsSync(venv) ? venv : "python", ["-X", "utf8", process.env.GAME_GATE_SCRIPT, "check"],
    { stdio: "inherit", windowsHide: true });
  assert.equal(gate.status, 0, "The game gate did not allow this run.");
}

function argumentsFor(prompt) {
  if (prompt.startsWith("Check summary ")) {
    const values = [...prompt.matchAll(/=(\S+)/g)].map(([, value]) => Number(value));
    const fields = ["observed_sharpe", "trial_sharpe_variance", "observations", "effective_trials", "skewness", "kurtosis", "nonzero_observations"];
    assert.equal(values.length, fields.length);
    return { tool: "website_check_summary", args: Object.fromEntries(fields.map((field, index) => [field, values[index]])) };
  }
  const [, tries, questions, best, average] = prompt.match(/^Best of (\d+) prompts on (\d+) questions: best (\d+) right, average of all tries (\d+(?:\.\d+)?) right\./);
  return { tool: "website_best_score", args: { best_correct: +best, average_correct: +average, questions: +questions, tries: +tries } };
}

class DeskRouter extends MockRouter {
  decide(_role, _tools, results, record) {
    const last = results.at(-1);
    if (record.tools.includes("trial_desk")) {
      return last ? { text: MockRouter.partnerText(last) } : { tool: "trial_desk", request: this.request };
    }
    if (record.tools.includes("examiner")) {
      return last ? { text: MockRouter.partnerText(last) } : { tool: "examiner", request: this.request };
    }
    if (!last) return argumentsFor(this.request);
    const receipt = JSON.parse(last);
    assert.equal(receipt.status, "succeeded");
    return { text: JSON.stringify(receipt.result) };
  }
}

const servers = [];
async function serve(folder, port, getHeaders = () => ({}), host = "127.0.0.1") {
  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url, deskOrigin).pathname;
    const base = pathname.startsWith("/runtime/") ? desk : folder;
    const file = path.resolve(base, `.${pathname === "/" ? "/index.html" : pathname}`);
    try {
      if (!file.startsWith(base + path.sep)) throw new Error("Bad path");
      const data = await readFile(file);
      response.writeHead(200, { "Content-Type": types[path.extname(file)] ?? "application/octet-stream", ...getHeaders(pathname) });
      response.end(data);
    } catch {
      response.writeHead(404).end();
    }
  }).listen(port, host);
  servers.push(server);
  await once(server, "listening");
  return server.address().port;
}

async function makeCaller(folder, routerUrl) {
  await mkdir(folder);
  const files = {
    "index.html": '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Example caller</title><main id="app"></main><script type="module" src="./app.js"></script>',
    "app.js": 'import { boot } from "./runtime/index.js"; await boot();',
    "caller.hocon": examples.hocon,
    "agent-manifest.json": JSON.stringify(examples.manifest).replaceAll("YOUR_ROUTER_URL", routerUrl),
    "links.json": JSON.stringify(examples.links),
    "bridge.js": examples.bridge,
    "module.js": examples.module,
    "bridge-refusal.js": examples.bridge.replace("best_correct: 39", "best_correct: 51"),
    "module-refusal.js": examples.module.replace("best_correct: 39", "best_correct: 51"),
  };
  for (const [name, content] of Object.entries(files)) await writeFile(path.join(folder, name), content);
  const builder = fileURLToPath(new URL("../../upstream/skills/agentify-website/scripts/build_network.mjs", import.meta.url));
  const built = spawnSync(process.execPath, [builder, "caller.hocon", "--manifest", "agent-manifest.json", "--runtime", path.join(desk, "runtime")],
    { cwd: folder, windowsHide: true, encoding: "utf8" });
  assert.equal(built.status, 0, `${built.stdout}\n${built.stderr}`);
}

let chrome;
let cdp;
let scratch;
const router = new DeskRouter(key, "", 0, 100);
const evidence = {};

async function withPage(url, width, height, use) {
  const run = new LinkCallRun(cdp, key);
  try {
    await run.open(url);
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 500 }, run.page);
    return await use(run);
  } catch (error) {
    const { requests, console: messages } = run.evidence();
    const failed = requests.filter(request => request.failed || request.status >= 400);
    if (failed.length || messages.length) console.error({ failed, messages });
    throw error;
  } finally {
    await run.close();
  }
}

async function screenshot(run, state, width, selector) {
  await run.evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: "start" })`);
  const png = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false }, run.page);
  await writeFile(path.join(output, `${state}-${width}.png`), Buffer.from(png.data, "base64"));
}

async function noOverflow(run, width, selector) {
  const sizes = await run.evaluate(`(() => {
    const section = document.querySelector(${JSON.stringify(selector)});
    return [window.innerWidth, document.documentElement.clientWidth, document.documentElement.scrollWidth, section.clientWidth, section.scrollWidth];
  })()`);
  assert.equal(sizes[0], width);
  assert.equal(sizes[2], sizes[1]);
  assert.equal(sizes[4], sizes[3]);
}

async function ask(run, request, decision = "allow") {
  router.use(request, 1);
  await run.turn(request, decision, 20000);
  assert.equal(run.outcome, "ended");
  return run.evaluate('document.querySelector("#ns-msgs .ns-msg.bot:last-child")?.innerText');
}

gameGate();
try {
  await mkdir(output, { recursive: true });
  await mkdir(path.join(root, ".omx"), { recursive: true });
  scratch = await mkdtemp(path.join(root, ".omx/m6-"));
  const getHeaders = staticHeaders(await readFile(path.join(desk, "_headers"), "utf8"));
  await serve(desk, Number(new URL(deskOrigin).port), getHeaders);
  const routerUrl = `http://127.0.0.1:${await router.listen(0)}/v1`;
  const callerDir = path.join(scratch, "caller");
  await makeCaller(callerDir, routerUrl);
  const caller = `http://[::1]:${await serve(callerDir, 0, undefined, "::1")}`;
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const debugPort = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const chromePath = process.platform === "win32" && process.env.ProgramFiles
    ? path.join(process.env.ProgramFiles, "Google", "Chrome", "Application", "chrome.exe") : undefined;
  const binary = ChromeLauncher.locate(process.env.CHROME ?? chromePath);
  assert.ok(binary, "Set CHROME to a Chrome executable.");
  chrome = new ChromeLauncher(binary, debugPort, path.join(scratch, "profile"), path.join(scratch, "chrome.log"));
  gameGate();
  await chrome.start();
  cdp = await CdpClient.connect(debugPort);

  for (const [width, height] of [[1280, 800], [390, 844]]) {
    evidence[width] = {};
    await withPage(deskOrigin, width, height, async run => {
      await run.waitFor('!document.querySelector("#score-form button").disabled', 10000, "score form");
      assert.equal(await run.evaluate('Boolean(window.__nsweb?.engine?.byokKey)'), false);
      await run.evaluate('document.querySelector("#score-form button").click()');
      const numbers = await run.evaluate('document.querySelector("#score-numbers").textContent');
      const formatted = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
      assert.ok(numbers.includes(`${formatted.format(expected.expected_best)} right`), numbers);
      assert.ok(numbers.includes(`${formatted.format(expected.chance * 100)} of 100`), numbers);
      assert.equal(await run.evaluate('document.querySelector("#score-outcome").textContent'), "Luck can explain this");
      assert.equal(await run.evaluate('document.querySelector("#score-assumes").textContent'), expectedRead.assumes);
      await noOverflow(run, width, "#best-score");
      await screenshot(run, "score", width, "#best-score");
      evidence[width].page = numbers;
      await run.evaluate('document.querySelector("[name=best_correct]").value = 51; document.querySelector("#score-form button").click()');
      assert.match(await run.evaluate('document.querySelector("#score-error").innerText'), /Best try.*cannot exceed/);
      await run.evaluate('document.querySelector("[name=best_correct]").value = 50; document.querySelector("#score-form button").click()');
      assert.equal(await run.evaluate('document.querySelector("#score-outcome").textContent'), "Luck rarely does this");
      await screenshot(run, "score-rare", width, "#best-score");
      const guideLink = await run.evaluate('document.querySelector("#calling-heading + p a").href');
      assert.equal(guideLink, `${deskOrigin}/CALLING.md`);
      const guide = await run.evaluate(`await fetch(${JSON.stringify(guideLink)}).then(r => r.text())`);
      assert.equal(guide, examples.guide);
      if (expectedTable) {
        const table = await run.evaluate(`Array.from(document.querySelectorAll("#experiment-counts tr"), row =>
          Array.from(row.querySelectorAll("td"), cell => Number(cell.textContent.replaceAll(",", ""))))`);
        assert.deepEqual(table, expectedTable);
        assert.match(await run.evaluate('document.querySelector("#experiment-takeaway").innerText'), /modest advantage often needed more history/);
        await noOverflow(run, width, "#search-experiment");
        await screenshot(run, "experiment", width, "#search-experiment");
        evidence[width].experiment = table;
      }
      await run.applySetup(routerUrl, model);
      const assistant = JSON.parse(await ask(run, examples.scores));
      sameNumbers(assistant, expectedRead);
      evidence[width].assistant = assistant;
    });

    await withPage(caller, width, height, async run => {
      const callsBefore = router.records.length;
      for (const kind of ["bridge", "module"]) {
        const checked = await run.evaluate(`(await import("./${kind}.js")).result`);
        sameNumbers(checked, kind === "bridge" ? expectedRead : expected);
        const refused = await run.evaluate(`(await import("./${kind}-refusal.js")).result`);
        assert.deepEqual(refused, bestScore({ ...score, best_correct: 51 }));
        evidence[width][kind] = checked;
      }
      assert.equal(router.records.length, callsBefore, "Direct examples do not contact the router");
      assert.ok(run.evidence().requests.some(request => request.url === `${deskOrigin}/out-of-how-many.js` && request.status === 200));
      await run.applySetup(routerUrl, model);
      const scores = JSON.parse(await ask(run, examples.scores));
      sameNumbers(scores, expectedRead);
      assert.ok(run.cardTexts.at(-1).includes(examples.scores));
      assert.ok(run.cardTexts.at(-1).includes(new URL(deskOrigin).host));
      const { nonzero_observations, ...summary } = argumentsFor(examples.trading).args;
      const trading = await ask(run, examples.trading);
      sameNumbers(JSON.parse(trading).checks, checkSummary(summary, { nonzero_observations }).checks);
      assert.ok(run.cardTexts.at(-1).includes(examples.trading));
      evidence[width].network = { scores, trading: JSON.parse(trading).checks, consent: run.cardTexts };
      const invalid = examples.scores.replace("best 39", "best 51");
      assert.deepEqual(JSON.parse(await ask(run, invalid)), bestScore({ ...score, best_correct: 51 }));
      assert.match(await ask(run, examples.scores, "decline"), /declined to contact/);
      const requests = run.evidence().requests.filter(request => new URL(request.url).origin === deskOrigin);
      assert.ok(requests.every(({ authorization, keyIn, cookies }) => !authorization && !keyIn.length && !cookies.includes("nsweb_byok_profiles_v1")));
    });
    if (width === 390) await withPage(deskOrigin, width, height, async run => {
      await run.waitFor('document.querySelector("#assistant-status").hidden', 10000, "failure examples");
      await run.evaluate('document.querySelector("#failure-drawer").open = true; document.querySelector("[data-failure=denied]").click()');
      await run.waitFor('document.querySelector(".ns-consent-actions")', 10000, "consent");
      const lines = await run.evaluate(`Array.from(document.querySelectorAll(".ns-consent-actions button"), button => {
        const range = document.createRange();
        range.selectNodeContents(button);
        return range.getClientRects().length;
      })`);
      assert.deepEqual(lines, [1, 1, 1]);
      await noOverflow(run, width, "#agent-app");
      await run.evaluate('document.querySelector(".ns-consent-actions .ghost").click()');
    });
  }
  await writeFile(path.join(output, "browser.json"), `${JSON.stringify(evidence, null, 2)}\n`);
  console.log("M6 browser checks passed at 1280x800 and 390x844.");
} finally {
  if (cdp) {
    await cdp.send("Browser.close").catch(() => {});
    cdp.close();
  }
  await chrome?.stop();
  await router.close();
  for (const server of servers) {
    if (!server.listening) continue;
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  }
  if (scratch) await rm(scratch, { recursive: true, force: true, maxRetries: 4 });
}
