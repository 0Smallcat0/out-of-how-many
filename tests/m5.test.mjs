import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { noisePicture } from "../tools/build-noise-picture.mjs";

test("the small random-walk picture regenerates every dot and identifies the pick by its yearly Sharpe", async () => {
  const source = await readFile(new URL("../desk/assets/noise-picture.json", import.meta.url), "utf8");
  assert.ok(Buffer.byteLength(source) < 20_000);
  const generated = await noisePicture();
  assert.deepEqual(JSON.parse(source), generated);
  assert.equal(generated.finalReturns.length, 450);
  assert.equal(generated.tries, 450);
  assert.equal(generated.periods, 2000);
  assert.equal(generated.bestColumn, 391);
  assert.equal((generated.finalReturns[generated.bestColumn - 1] * 100).toFixed(1), "25.0");
  assert.equal(generated.annualizedSharpe.toFixed(3), "1.198");
  assert.equal(generated.aboveZero, 99);
  assert.equal(generated.inactive, 30);
  assert.equal(generated.finalReturns.filter(value => value > generated.finalReturns[generated.bestColumn - 1]).length, 2);
});

test("both static pages publish their name and local preview assets and ship the same theme", async () => {
  const read = name => readFile(new URL(`../${name}`, import.meta.url));
  assert.deepEqual(await read("desk/assets/theme.css"), await read("shelf/assets/theme.css"));
  for (const site of ["desk", "shelf"]) {
    const html = (await read(`${site}/index.html`)).toString();
    const [, title] = html.match(/<title>([^<]+)<\/title>/);
    assert.equal(html.match(/<h1>([^<]+)<\/h1>/)[1], title);
    assert.equal(html.match(/property="og:title" content="([^"]+)"/)[1], title);
    assert.match(html, /name="description" content="[^"]+"/);
    if (site === "desk") {
      for (const text of [html.match(/name="description" content="([^"]+)"/)[1], html.match(/class="lede">([^<]+)/)[1]]) {
        assert.match(text, /prompt score.*model score.*trading/i);
      }
      const css = (await read("desk/assets/app.css")).toString();
      assert.match(css, /\.ns-consent-actions\s*\{[^}]*flex-wrap:\s*wrap/);
      assert.match(css, /\.ns-consent-actions button\s*\{[^}]*white-space:\s*nowrap/);
    }
    assert.match(html, /property="og:image:alt" content="[^"]+"/);
    const [, policy] = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/);
    assert.match(policy, /default-src 'none'; script-src 'self';/);
    assert.match(policy, /connect-src 'self' https: http:;/);
    for (const pattern of [/property="og:image" content="\.\/([^"]+)"/, /rel="icon" href="\.\/([^"]+)"/]) {
      assert.ok((await read(`${site}/${html.match(pattern)[1]}`)).length > 0);
    }
  }
});
