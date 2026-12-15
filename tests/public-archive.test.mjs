import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const privateNames = ["\u0041dministrator", ".\u0063laude", ".\u0073bk", "\u0043odex", "\u0043laude"];
const privateText = new RegExp(String.raw`\b[A-Z]:[\\/]|${privateNames.map(name => name.replaceAll(".", "\\.")).join("|")}`, "i");
const han = /\p{Script=Han}/u;

function textViolations(name, text) {
  const issues = [];
  if (!/^(?:desk|shelf)\/runtime\//.test(name) && privateText.test(`${name}\n${text}`)) issues.push("private identifier or drive path");
  if (!/^(?:desk|shelf)\/samples\//.test(name) && han.test(`${name}\n${text}`)) issues.push("Han characters");
  return issues;
}

function markdownTargets(source) {
  const prose = source.replace(/^\s*(?:`{3,}|~{3,})[^\n]*\n[\s\S]*?^\s*(?:`{3,}|~{3,})[^\S\n]*$/gm, "")
    .replace(/`+[^`\n]+`+/g, "");
  const pattern = /\]\(\s*(?:<([^>\n]+)>|((?:[^\s()]+|\([^\s()]*\))+))|^\s*\[[^\]\n]+\]:\s*(?:<([^>\n]+)>|(\S+))|\b(?:href|src)=["']([^"']+)["']/gm;
  return [...prose.matchAll(pattern)].map(match => match.slice(1).find(Boolean));
}

function normalizeLink(from, target) {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target)) return null;
  const filename = decodeURIComponent(target.split(/[?#]/, 1)[0]);
  if (!filename) return from;
  if (filename.startsWith("/")) return path.posix.normalize(filename.slice(1));
  return path.posix.normalize(path.posix.join(path.posix.dirname(from), filename));
}

test("archive checks catch private paths, internal names, nonpublic characters and Markdown targets", () => {
  const forbidden = ["C" + ":/working", "D" + ":/working", "C" + ":\\working", ...privateNames];
  for (const value of forbidden) assert.deepEqual(textViolations("README.md", value), ["private identifier or drive path"], value);
  assert.deepEqual(textViolations("desk/runtime/example.js", forbidden.join(" ")), []);
  assert.deepEqual(textViolations("desk/index.html", String.fromCodePoint(0x4E2D)), ["Han characters"]);
  assert.deepEqual(textViolations("desk/samples/example.json", String.fromCodePoint(0x4E2D)), []);
  assert.deepEqual(markdownTargets("[a](../one.md) ![b](<image name.png>)\n[n]: next.md\n```md\n[x](fake)\n```"),
    ["../one.md", "image name.png", "next.md"]);
  assert.equal(normalizeLink("conformance/evidence.md", "../README.md#tests"), "README.md");
});

test("git archive HEAD contains the public project and no broken Markdown links", async t => {
  const temporary = await mkdtemp(path.join(tmpdir(), "how-many-archive-"));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const folder = path.join(temporary, "public");
  const tar = path.join(temporary, "public.tar");
  await mkdir(folder);
  execFileSync("git", ["archive", "--format=tar", `--output=${tar}`, "HEAD"], { cwd: root, windowsHide: true });
  execFileSync("tar", ["-xf", path.basename(tar), "-C", path.basename(folder)], { cwd: temporary, windowsHide: true });
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const byName = new Map(entries.map(entry => [
    path.relative(folder, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"), entry,
  ]));
  for (const required of ["README.md", "LICENSE", "NOTICE", "desk/CALLING.md", "desk/out-of-how-many.js",
    "desk/runtime/LICENSE.txt", "conformance/evidence.md", "conformance/experiment/results.json", "shelf/index.html"]) {
    assert.ok(byName.has(required), `Missing from archive: ${required}`);
  }
  const issues = [];
  for (const [name, entry] of byName) {
    if (/^[^/]*-report\.md$|^\.omx\//.test(name)) issues.push(`${name}: internal file`);
    if (!entry.isFile()) continue;
    const bytes = await readFile(path.join(folder, name));
    const source = bytes.includes(0) ? "" : bytes.toString("utf8");
    issues.push(...textViolations(name, source).map(issue => `${name}: ${issue}`));
    if (!name.toLowerCase().endsWith(".md")) continue;
    for (const target of markdownTargets(source)) {
      const destination = normalizeLink(name, target);
      if (destination !== null && !byName.has(destination.replace(/\/$/, ""))) issues.push(`${name}: missing ${target}`);
    }
  }
  assert.deepEqual(issues, []);
  for (const file of ["LICENSE", "NOTICE"]) {
    assert.deepEqual(await readFile(path.join(folder, file)), await readFile(path.join(folder, "desk", file)));
  }
});
