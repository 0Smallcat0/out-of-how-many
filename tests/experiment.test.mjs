import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { assertCalibration } from "../tools/search-experiment.mjs";
import { experimentTable } from "../tools/build-experiment-page.mjs";

test("the experiment stops when the fixed-column Wilson interval misses five percent", () => {
  const { wilson95 } = assertCalibration(50, 1000);
  assert.ok(wilson95[0] < 0.05 && wilson95[1] > 0.05);
  assert.throws(() => assertCalibration(80, 1000), /Wilson 95% interval.*excludes 0\.05.*No results written/);
  assert.throws(() => assertCalibration(20, 1000), /Wilson 95% interval.*excludes 0\.05.*No results written/);
});

test("desk table reflects the stored experiment counts except the correlated world", async () => {
  const read = file => readFile(new URL(`../${file}`, import.meta.url), "utf8");
  const page = await read("desk/index.html");
  const results = JSON.parse(await read("conformance/experiment/results.json"));
  assert.equal(experimentTable(page, results), page);
  const table = page.match(/<tbody id="experiment-counts">([\s\S]*?)<\/tbody>/)[1];
  const actual = [...table.matchAll(/<tr><th[^>]+>[^<]+<\/th><td>([\d,]+)<\/td><td>([\d,]+)<\/td><td>([\d,]+)<\/td><\/tr>/g)]
    .map(row => row.slice(1).map(value => Number(value.replaceAll(",", ""))));
  assert.deepEqual(actual, results.worlds.filter(world => world.id !== "W3")
    .map(world => ["R1", "R2", "R3"].map(rule => world.counts[rule].kept)));
});
