// src/proof/mine.ts
// Finds what a change moved away from by measuring the code, without an LLM.
import { canReadCalls, canReadImports, factsOf } from "./facts";
import { resolveImport, runRule } from "./rules";
import { Tree } from "./tree";
import { GuardDraft, Rule, RuleSchema } from "./types";

export interface Drop {
  module: string;
  before: number;
  after: number;
  /** The package was also removed from the manifest. */
  removedDependency: boolean;
  /** Top-level folders that imported it, so that a drafted scope fits this repository. */
  folders: string[];
}

/** "lodash/get" is part of lodash, and "@scope/pkg/x" is part of "@scope/pkg". */
export function packageName(spec: string, file: string): string | null {
  if (spec.startsWith(".") || spec.startsWith("/")) return null;
  if (file.endsWith(".py")) return spec.split(".")[0];
  const parts = spec.split("/");
  return spec.startsWith("@") ? (parts.length > 1 ? parts.slice(0, 2).join("/") : null) : parts[0];
}

function packagesIn(tree: Tree, files: string[]): Set<string> {
  const names = new Set<string>();
  for (const file of files) {
    const content = tree.read(file);
    if (!content) continue;
    for (const i of factsOf(file, content.key, content.text).imports) {
      const name = packageName(i.name, file);
      if (name) names.add(name);
    }
  }
  return names;
}

const foldersOf = (files: string[]) =>
  [...new Set(files.map((f) => (f.includes("/") ? `${f.slice(0, f.indexOf("/"))}/**` : f)))].slice(0, 6);

const importRule = (module: string): Rule =>
  RuleSchema.parse({ kind: "forbid_import", module, scope: ["**"] });
const dependencyRule = (name: string): Rule => RuleSchema.parse({ kind: "forbid_dependency", package: name });

/** Packages that fewer places import after the change than before it. */
export function findDrops(base: Tree, head: Tree): Drop[] {
  const readable = base.paths.filter(canReadImports);
  base.load(readable);
  head.load(readable.filter((p) => head.has(p)));
  const changed = readable.filter((p) => base.read(p)?.key !== head.read(p)?.key);

  return [...packagesIn(base, changed)]
    .map((module) => {
      const before = runRule(importRule(module), base);
      return { module, before: before.length, folders: foldersOf(before.map((v) => v.file)) };
    })
    .map(({ module, before, folders }) => ({
      module,
      before,
      folders,
      after: runRule(importRule(module), head).length,
      removedDependency:
        runRule(dependencyRule(module), base).length > 0 && runRule(dependencyRule(module), head).length === 0,
    }))
    .filter((d) => d.after < d.before)
    .sort((a, b) => Number(b.removedDependency) - Number(a.removedDependency) || b.before - b.after - (a.before - a.after))
    .slice(0, 15);
}

/**
 * Calls and folder-to-folder imports that a change got rid of entirely. These are
 * only hints for the LLM: most calls that disappear are not a decision.
 */
export function findRemovedPatterns(base: Tree, head: Tree, drops: Drop[] = []): string[] {
  const count = (tree: Tree) => {
    const calls = new Map<string, Set<string>>();
    const edges = new Map<string, Set<string>>();
    const add = (map: Map<string, Set<string>>, key: string, file: string) =>
      (map.get(key) ?? map.set(key, new Set()).get(key)!).add(file);
    for (const file of tree.paths.filter(canReadCalls)) {
      const content = tree.read(file);
      if (!content) continue;
      const facts = factsOf(file, content.key, content.text);
      for (const c of facts.calls) add(calls, c.name, file);
      for (const i of facts.imports) {
        const target = resolveImport(file, i.name, tree);
        const [from, to] = [folderOf(file), target && folderOf(target)];
        if (to && from !== to) add(edges, `${from}/** imports ${to}/**`, file);
      }
    }
    return { calls, edges };
  };
  const [before, after] = [count(base), count(head)];
  const gone = (a: Map<string, Set<string>>, b: Map<string, Set<string>>) =>
    [...a].filter(([k, files]) => files.size >= 2 && !b.has(k)).sort((x, y) => y[1].size - x[1].size).slice(0, 8);
  return [
    ...gone(before.edges, after.edges).map(([k, files]) => `${k}: in ${files.size} files before, 0 after`),
    // When a package went away, so did calls to what it exported. Banning the
    // package covers those, and a local function may well reuse such a name.
    ...(drops.some((d) => d.after === 0) ? [] : gone(before.calls, after.calls).map(([k, files]) => `calls to ${k}(): in ${files.size} files before (${foldersOf([...files]).join(", ")}), 0 after`)),
  ];
}

const folderOf = (file: string) => file.split("/").slice(0, -1).slice(0, 3).join("/") || ".";

/** Removing every import and the package itself is a decision, whether or not anybody wrote it down. */
export function guardsFromDrops(drops: Drop[]): GuardDraft[] {
  return drops
    .filter((d) => d.removedDependency && d.after === 0)
    .slice(0, 5)
    .map((d) => ({ statement: `${d.module} was removed and should not come back.`, rule: importRule(d.module) }));
}

export const describeDrops = (drops: Drop[]): string[] =>
  drops.map((d) => `imports of ${d.module}: ${d.before} before (in ${d.folders.join(", ")}), ${d.after} after${d.removedDependency ? ", and the dependency was removed" : ""}`);
