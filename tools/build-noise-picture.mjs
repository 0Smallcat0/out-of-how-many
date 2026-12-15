import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { parseTrialCsv } from "../desk/assets/engine/parse.js";
import { compoundReturns, noisePick } from "../desk/assets/returns-picture.js";

export async function noisePicture() {
  const text = await readFile(new URL("../desk/samples/noise-450.csv", import.meta.url), "utf8");
  const parsed = parseTrialCsv(text);
  if (!parsed.ok) throw new Error(parsed.reason);
  const finalReturns = compoundReturns(parsed.matrix);
  return {
    tries: finalReturns.length,
    periods: parsed.matrix.length,
    ...noisePick(parsed.matrix),
    aboveZero: finalReturns.filter(value => value > 0).length,
    inactive: finalReturns.filter((value, column) => value === 0 && parsed.matrix.every(row => row[column] === 0)).length,
    finalReturns,
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const output = new URL("../desk/assets/noise-picture.json", import.meta.url);
  const generated = `${JSON.stringify(await noisePicture())}\n`;
  if (process.argv.includes("--check")) {
    if (await readFile(output, "utf8") !== generated) throw new Error("The random-walk picture is stale.");
  } else {
    await writeFile(output, generated);
  }
}
