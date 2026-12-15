import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const page = new URL("../desk/index.html", import.meta.url);
const artifact = new URL("../conformance/experiment/results.json", import.meta.url);

export function experimentTable(html, results) {
  const labels = new Map([
    ["W1", "20 tries on noise"], ["W2", "100 tries on noise"],
    ["W4", "One modest advantage, 1,000 days"], ["W5", "Same advantage, 2,000 days"],
    ["W6", "One stronger advantage, 1,000 days"],
  ]);
  const worlds = new Map(results.worlds.map(world => [world.id, world]));
  const number = new Intl.NumberFormat("en-US");
  const rows = [...labels].map(([id, label]) => {
    const { counts } = worlds.get(id);
    const cells = ["R1", "R2", "R3"].map(rule => `<td>${number.format(counts[rule].kept)}</td>`).join("");
    return `            <tr><th scope="row">${label}</th>${cells}</tr>`;
  }).join("\n");
  const short = worlds.get("W4").counts.R3.kept_real.kept;
  const long = worlds.get("W5").counts.R3.kept_real.kept;
  const takeaway = `A real but modest advantage often needed more history to pass, with ${short} real picks kept at 1,000 days and ${long} at 2,000 days.`;
  return html.replace(/(<tbody id="experiment-counts">\n)[\s\S]*?( {10}<\/tbody>)/, `$1${rows}\n$2`)
    .replace(/(<p id="experiment-takeaway">)[^<]*(<\/p>)/, `$1${takeaway}$2`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const html = await readFile(page, "utf8");
  const generated = experimentTable(html, JSON.parse(await readFile(artifact, "utf8")));
  if (process.argv.includes("--check")) {
    if (html !== generated) throw new Error("The experiment table is stale.");
  } else {
    await writeFile(page, generated);
  }
}
