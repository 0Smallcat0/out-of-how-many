/** Read exact paths and trailing wildcards from a static site's _headers file. */
export function staticHeaders(text) {
  const rules = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("/")) rules.push({ path: line.trim(), headers: {} });
    if (!/^\s+[^\s:]+:/.test(line)) continue;
    const separator = line.indexOf(":");
    rules.at(-1).headers[line.slice(0, separator).trim().toLowerCase()] = line.slice(separator + 1).trim();
  }
  return pathname => Object.assign({}, ...rules.filter(rule => rule.path.endsWith("*")
    ? pathname.startsWith(rule.path.slice(0, -1)) : pathname === rule.path).map(rule => rule.headers));
}
