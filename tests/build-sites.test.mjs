import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { auditOrigins, buildSites } from "../tools/build-sites.mjs";
import { configuredOrigins, deskOrigin, shelfOrigin } from "../tools/site-origins.mjs";

test("live build validates the two origins and rewires both sites", async t => {
  assert.deepEqual(configuredOrigins({}), { desk: deskOrigin, shelf: shelfOrigin });
  assert.throws(() => configuredOrigins({ DESK_ORIGIN: "http://desk.example" }), /DESK_ORIGIN.*HTTPS/);
  assert.throws(() => configuredOrigins({ SHELF_ORIGIN: "https://shelf.example/path" }), /SHELF_ORIGIN.*origin/);
  assert.throws(() => configuredOrigins({ DESK_ORIGIN: shelfOrigin + "/" }), /must be different/);
  const origins = configuredOrigins({ DESK_ORIGIN: "https://desk.pages.dev", SHELF_ORIGIN: "https://shelf.pages.dev" });
  const parent = fileURLToPath(new URL("../.omx/", import.meta.url));
  await mkdir(parent, { recursive: true });
  const dist = await mkdtemp(path.join(parent, "build-test-"));
  t.after(() => rm(dist, { recursive: true }));
  await buildSites(origins, dist);
  const read = file => readFile(path.join(dist, file), "utf8");
  const manifest = JSON.parse(await read("shelf/agent-manifest.json"));
  const network = JSON.parse(await read("shelf/strategy_shelf.network.json"));
  assert.deepEqual(manifest.allowed_peers, [origins.desk]);
  assert.deepEqual(Object.keys(network.link_labels), [`${origins.desk}/trial_desk`]);
  assert.ok(network.tools.find(tool => tool.name === "summary_clerk").tools.includes(`${origins.desk}/trial_desk`));
  assert.ok((await read("shelf/strategy_shelf.hocon")).includes(`${origins.desk}/trial_desk`));
  assert.ok((await read("shelf/index.html")).includes(`frame-src 'self' ${origins.desk};`));
  assert.ok((await read("desk/index.html")).includes(`frame-src 'self' ${origins.shelf};`));
  for (const site of ["desk", "shelf"]) {
    assert.match(await read(`${site}/404.html`), /Not found.*href="\/llms.txt"/);
    const { actions } = JSON.parse(await read(`${site}/agent-manifest.json`));
    assert.equal(actions.bridge, "./bridge/action-bridge");
    assert.match(await read(`${site}/bridge/action-bridge.html`), /runtime\/action-bridge\.js/);
  }
  const guide = await read("desk/CALLING.md");
  const mcp = JSON.parse(await read("desk/agent-mcp.json"));
  assert.equal(mcp.available, true);
  assert.equal(mcp.url, origins.desk + "/mcp");
  assert.deepEqual(JSON.parse(await read("desk/.well-known/nsdeploy-agent.json")), mcp);
  assert.equal(JSON.parse(await read("shelf/agent-mcp.json")).available, false);
  const server = JSON.parse(await read("desk/.well-known/mcp.json"));
  assert.deepEqual(server.remotes, [{ type: "streamable-http", url: mcp.url }]);
  const card = JSON.parse(await read("desk/.well-known/agent-card.json"));
  assert.deepEqual(server.tools.map(t => t.name), card.skills.map(s => s.id));
  assert.ok(card.description.includes(mcp.url));
  assert.ok((await read("desk/llms.txt")).includes(mcp.url));
  assert.match(await read("desk/_headers"), /\/\.well-known\/mcp\.json\s+Access-Control-Allow-Origin: \*/);
  assert.ok(guide.includes(`"${origins.desk}/bridge/action-bridge"`));
  assert.ok(guide.includes(`${origins.desk}/trial_desk`) && guide.includes(`${origins.desk}/out-of-how-many.js`));
  assert.ok(!guide.includes(deskOrigin));

  const desk = path.join(dist, "desk");
  await writeFile(path.join(desk, "CALLING.md"), `${guide}\nhttp://127.0.0.1:8080/stale\n`);
  await assert.rejects(auditOrigins(desk, Object.values(origins)), /CALLING\.md names an unexpected origin/);

  // A stale origin in an unrelated copied artifact must fail the same audit.
  const shelf = path.join(dist, "shelf");
  await writeFile(path.join(shelf, "stale.css"), '.link { background: url("https://old.example/icon.svg"); }');
  await assert.rejects(auditOrigins(shelf, Object.values(origins)), /stale\.css names an unexpected origin: https:\/\/old\.example/);
});
