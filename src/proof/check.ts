// src/proof/check.ts
// Holds a change to the decisions that were proven before it.
import { addedViolations, countByFile, Renames } from "./prove";
import { readDecisions, StoredDecision } from "./record";
import { runRule } from "./rules";
import { Tree } from "./tree";
import { Guard, Violation } from "./types";

export interface Finding {
  decision: StoredDecision;
  guard: Guard;
  violations: Violation[];
}

export interface CheckResult {
  ok: boolean;
  /** How many rules were run. */
  checked: number;
  findings: Finding[];
  /** The author said openly that this change replaces the decision. */
  superseded: { decision: StoredDecision; violations: number }[];
  /** Records this change edits or deletes without saying so. */
  tampered: { decision: StoredDecision; how: string }[];
  broken: { path: string; error: string }[];
}

/** Reads "Supersedes: D-42" lines. It must be a line of its own, so quoting one is harmless. */
export function supersededIds(text: string): Set<string> {
  const ids = new Set<string>();
  for (const m of text.matchAll(/^[ \t]*supersedes:?[ \t]+(D-[A-Za-z0-9]+(?:[ \t]*,[ \t]*D-[A-Za-z0-9]+)*)[ \t]*\r?$/gim)) {
    for (const id of m[1].split(",")) ids.add(id.trim().toUpperCase());
  }
  return ids;
}

/**
 * Rules come from `trusted`, the branch being merged into, so a change can't
 * pass by deleting the rule it breaks. Without a base, violations are measured
 * against what was left when the decision was recorded.
 */
export function checkDecisions(opts: {
  trusted: Tree;
  head: Tree;
  base?: Tree;
  renames?: Renames;
  description?: string;
}): CheckResult {
  const { trusted, head, base, renames } = opts;
  const replaced = supersededIds(opts.description ?? "");
  const { decisions, broken } = readDecisions(trusted);
  const result: CheckResult = { ok: true, checked: 0, findings: [], superseded: [], tampered: [], broken };
  const atHead = new Map(readDecisions(head).decisions.map((d) => [d.id, d]));
  // A branch that is behind has not deleted the records it never had.
  const atBase = base ? new Set(readDecisions(base).decisions.map((d) => d.id)) : new Set<string>();

  for (const decision of decisions) {
    if (decision.status !== "accepted") continue;
    const isReplaced = replaced.has(decision.id.toUpperCase());
    let broke = 0;

    for (const guard of decision.guards) {
      result.checked++;
      const known = base ? runRule(guard.rule, base) : [];
      const allowed = base ? countByFile(known) : guard.remaining;
      const violations = addedViolations(runRule(guard.rule, head), allowed, renames, known);
      broke += violations.length;
      if (violations.length && !isReplaced) result.findings.push({ decision, guard, violations });
    }
    if (isReplaced) {
      result.superseded.push({ decision, violations: broke });
      continue;
    }
    if (atBase.has(decision.id)) {
      const now = atHead.get(decision.id);
      if (!now) result.tampered.push({ decision, how: "deletes" });
      else if (now.status !== decision.status || JSON.stringify(now.guards) !== JSON.stringify(decision.guards)) {
        result.tampered.push({ decision, how: "rewrites the rules of" });
      }
    }
  }
  result.ok = !result.findings.length && !result.tampered.length && !result.broken.length;
  return result;
}
