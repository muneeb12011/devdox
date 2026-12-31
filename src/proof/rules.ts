// src/proof/rules.ts
// Runs one rule over one snapshot. No LLM: the same input always gives the same answer.
import picomatch from "picomatch";
import { posix } from "path";
import { canReadCalls, canReadImports, factsOf } from "./facts";
import { Tree } from "./tree";
import { Rule, Violation } from "./types";

export const DECISIONS_DIR = "docs/decisions";

const matcher = (globs: string[]) =>
  globs.length ? picomatch(globs, { dot: true, noextglob: true, nonegate: true }) : () => false;

/** Files the rule looks at and is able to read. */
export function filesInScope(rule: Rule, tree: Tree): string[] {
  const inside = matcher(rule.scope);
  const outside = matcher(rule.except);
  return tree.paths.filter(
    (p) => !p.startsWith(`${DECISIONS_DIR}/`) && inside(p) && !outside(p) && readable(rule, p)
  );
}

function readable(rule: Rule, path: string): boolean {
  switch (rule.kind) {
    case "forbid_import":
      return canReadImports(path);
    case "forbid_layer":
    case "forbid_call":
    case "require_call":
      return canReadCalls(path);
    case "forbid_dependency":
      return /(^|\/)(package\.json|requirements[^/]*\.txt)$/.test(path);
    case "forbid_text":
      return true;
  }
}

export function runRule(rule: Rule, tree: Tree): Violation[] {
  const files = filesInScope(rule, tree);
  tree.load(files);
  const found: Violation[] = [];
  const inTarget = rule.kind === "forbid_layer" ? matcher([rule.target]) : null;

  for (const file of files) {
    const content = tree.read(file);
    if (!content) continue;
    const rows = content.text.split("\n");
    const hit = (line: number, snippet = rows[line - 1] ?? "") =>
      found.push({ file, line, snippet: snippet.trim().slice(0, 160) });

    switch (rule.kind) {
      case "forbid_import":
        for (const i of factsOf(file, content.key, content.text).imports) {
          if (sameModule(i.name, rule.module, file)) hit(i.line);
        }
        break;
      case "forbid_layer":
        for (const i of factsOf(file, content.key, content.text).imports) {
          const target = resolveImport(file, i.name, tree);
          if (target && inTarget!(target)) hit(i.line);
        }
        break;
      case "forbid_call":
        for (const c of factsOf(file, content.key, content.text).calls) {
          if (c.name === rule.callee) hit(c.line);
        }
        break;
      case "require_call":
        if (!factsOf(file, content.key, content.text).calls.some((c) => c.name === rule.callee)) {
          hit(1, `no call to ${rule.callee}()`);
        }
        break;
      case "forbid_text":
        rows.forEach((row, n) => row.includes(rule.text) && hit(n + 1));
        break;
      case "forbid_dependency": {
        const line = findDependency(file, content.text, rows, rule.package);
        if (line) hit(line);
        break;
      }
    }
  }
  return found;
}

/** "lodash" also covers "lodash/get", and Python's "requests" covers "requests.auth". */
function sameModule(name: string, module: string, file: string): boolean {
  const separator = file.endsWith(".py") ? "." : "/";
  return name === module || name.startsWith(module + separator);
}

const EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"];

export function resolveImport(from: string, spec: string, tree: Tree): string | null {
  if (!spec.startsWith(".")) return null;
  const path = posix.normalize(posix.join(posix.dirname(from), spec));
  // TypeScript projects write "./a.js" for a file that is really "./a.ts".
  const bare = path.replace(/\.(m|c)?js$/, "");
  const candidates = [
    path,
    ...EXTENSIONS.map((e) => path + e),
    ...(bare !== path ? EXTENSIONS.map((e) => bare + e) : []),
    ...EXTENSIONS.map((e) => posix.join(path, `index${e}`)),
  ];
  return candidates.find((c) => tree.has(c)) ?? null;
}

/** The line that declares the package, or 0. */
function findDependency(file: string, text: string, rows: string[], name: string): number {
  if (file.endsWith(".txt")) {
    return rows.findIndex((r) => (r.match(/^\s*([\w.-]+)/)?.[1] ?? "").toLowerCase() === name.toLowerCase()) + 1;
  }
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    return 0;
  }
  const groups = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
  if (!groups.some((g) => json?.[g] && Object.prototype.hasOwnProperty.call(json[g], name))) return 0;
  return rows.findIndex((r) => r.trim().startsWith(`${JSON.stringify(name)}:`)) + 1 || 1;
}

export function describeRule(rule: Rule): string {
  const where = rule.scope.map((s) => `\`${s}\``).join(", ");
  const but = rule.except.length ? `, except ${rule.except.map((s) => `\`${s}\``).join(", ")}` : "";
  switch (rule.kind) {
    case "forbid_import":
      return `no import of \`${rule.module}\` in ${where}${but}`;
    case "forbid_layer":
      return `no import of \`${rule.target}\` from ${where}${but}`;
    case "forbid_call":
      return `no call to \`${rule.callee}()\` in ${where}${but}`;
    case "require_call":
      return `every file in ${where} calls \`${rule.callee}()\`${but}`;
    case "forbid_text":
      return `no \`${rule.text.replace(/`/g, "'")}\` in ${where}${but}`;
    case "forbid_dependency":
      return `no dependency on \`${rule.package}\` in ${where}${but}`;
  }
}
