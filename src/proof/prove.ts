// src/proof/prove.ts
// The proof: a rule must fail on the code before the PR and pass on the code after it.
import { filesInScope, runRule } from "./rules";
import { Tree } from "./tree";
import { Proof, Rule, Violation } from "./types";

/** New path to old path, for files the change renamed. */
export type Renames = Map<string, string>;

export function countByFile(violations: Violation[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const v of violations) counts[v.file] = (counts[v.file] ?? 0) + 1;
  return counts;
}

/** Violations at head beyond what each file was already allowed to have. */
export function addedViolations(
  head: Violation[],
  allowed: Record<string, number>,
  renames: Renames = new Map(),
  known: Violation[] = []
): Violation[] {
  const oldName = (file: string) => (file in allowed ? file : renames.get(file) ?? file);
  const oldLines = new Set(known.map((v) => `${v.file}\0${v.snippet}`));
  const added: Violation[] = [];
  for (const [file, count] of Object.entries(countByFile(head))) {
    const extra = count - (allowed[oldName(file)] ?? 0);
    if (extra <= 0) continue;
    // Point at lines that are new, rather than at old ones that happen to come first.
    const isOld = (v: Violation) => Number(oldLines.has(`${oldName(file)}\0${v.snippet}`));
    const inFile = head.filter((v) => v.file === file).sort((x, y) => isOld(x) - isOld(y));
    added.push(...inFile.slice(0, extra).sort((x, y) => x.line - y.line));
  }
  return added;
}

export function prove(rule: Rule, base: Tree, head: Tree, renames: Renames = new Map()): Proof {
  const before = runRule(rule, base);
  const after = runRule(rule, head);
  const remaining = countByFile(after);
  const result = (verdict: Proof["verdict"], reason: string, example?: Violation): Proof => ({
    verdict,
    reason,
    before: before.length,
    after: after.length,
    example,
    remaining,
  });

  if (filesInScope(rule, head).length === 0) {
    return result("rejected", "The rule matches no file it can read after this PR, so it could never fail.");
  }
  if (before.length === 0) {
    return after.length
      ? result("rejected", "This PR itself breaks the rule.", after[0])
      : result("rejected", "The code already followed this rule before the PR, so the PR does not demonstrate it.");
  }
  const added = addedViolations(after, countByFile(before), renames, before);
  if (added.length) {
    return result("rejected", `This PR adds new violations, the first at ${added[0].file}:${added[0].line}.`, added[0]);
  }

  const left = new Set(after.map((v) => `${v.file}\0${v.snippet}`));
  const fixed = before.find((v) => !left.has(`${v.file}\0${v.snippet}`)) ?? before[0];
  if (after.length === 0) {
    return result("proven", `Broken ${times(before.length)} before this PR, never after it.`, fixed);
  }
  if (after.length < before.length) {
    return result("ratchet", `Broken ${times(before.length)} before this PR, ${times(after.length)} after it. The rest are known and may only shrink.`, fixed);
  }
  return result("rejected", `Broken ${times(before.length)} both before and after this PR.`, after[0]);
}

const times = (n: number) => (n === 1 ? "once" : `${n} times`);
