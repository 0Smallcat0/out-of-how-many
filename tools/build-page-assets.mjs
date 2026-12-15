import { copyFile, readFile, writeFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const file = path => new URL(path, root);
const check = process.argv.includes("--check");

for (const name of ["theme.css", "pick.svg"]) {
  const desk = file(`desk/assets/${name}`);
  const shelf = file(`shelf/assets/${name}`);
  if (check) {
    if (!(await readFile(desk)).equals(await readFile(shelf))) throw new Error(`Shelf ${name} is stale.`);
  } else await copyFile(desk, shelf);
}

for (const site of ["desk", "shelf"]) {
  const page = file(`${site}/index.html`);
  const html = await readFile(page, "utf8");
  // The HTML title is the source of the page name, including with scripts off.
  const [, name] = html.match(/<title>([^<]+)<\/title>/);
  const attribute = name.replaceAll('"', "&quot;");
  const updated = html.replace(/(<h1>)[^<]+(<\/h1>)/, (_all, start, end) => start + name + end)
    .replace(/(property="og:title" content=")[^"]+(")/, (_all, start, end) => start + attribute + end);
  if (check) {
    if (html !== updated) throw new Error(`${site} name is stale.`);
  } else if (html !== updated) await writeFile(page, updated);
}
