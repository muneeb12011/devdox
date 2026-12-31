// src/proof/analyze.ts
// Draft with an LLM, check with code, and let the LLM retry once with the failures.
import { CheckedClaim, checkClaims, supportOf } from "./claims";
import { describeDrops, findDrops, findRemovedPatterns, guardsFromDrops } from "./mine";
import { prove, Renames } from "./prove";
import { Analysis, CheckedGuard } from "./record";
import { Tree } from "./tree";
import { Claim, Draft, Evidence, GuardDraft } from "./types";

export type Drafter = (evidence: Evidence[], failures: string[], measured: string[]) => Promise<Draft>;

export interface Subject {
  title: string;
  source: string;
  base: { sha: string; tree: Tree };
  head: { sha: string; tree: Tree };
  renames?: Renames;
  evidence: Evidence[];
}

/** Checks a draft against the evidence and both versions of the code. */
export function certify(subject: Subject, draft: Draft): Analysis {
  const guards = draft.guards.map((g) => ({
    draft: g,
    proof: prove(g.rule, subject.base.tree, subject.head.tree, subject.renames),
  }));
  return {
    title: subject.title,
    source: subject.source,
    base: subject.base.sha,
    head: subject.head.sha,
    evidence: subject.evidence,
    claims: withoutEchoes(checkClaims(uniqueClaims(draft.claims), subject.evidence)),
    guards: dedupe(guards),
  };
}

export async function analyze(subject: Subject, drafter: Drafter): Promise<Analysis> {
  const drops = findDrops(subject.base.tree, subject.head.tree);
  const measured = [...describeDrops(drops), ...findRemovedPatterns(subject.base.tree, subject.head.tree, drops)];
  const mined = guardsFromDrops(drops);
  const draft = await drafter(subject.evidence, [], measured);
  const first = certify(subject, { ...draft, guards: [...draft.guards, ...mined] });
  first.guards = withoutRepeats(first.guards, mined);

  const rejected = first.guards.filter((g) => g.proof.verdict === "rejected");
  const dropped = first.claims.filter((c) => !c.ok);
  // Another LLM call is only worth it for a broken rule, or when no sentence survived.
  if (!rejected.length && (!dropped.length || dropped.length < first.claims.length)) return first;
  const failures = [
    ...dropped.map((c) => `CLAIM "${c.claim.text}": ${c.reason}`),
    ...rejected.map((g) => `RULE ${JSON.stringify(g.draft.rule)}: ${g.proof.reason}`),
  ];

  let second: Analysis;
  try {
    second = certify(subject, await drafter(subject.evidence, failures, measured));
  } catch (err: any) {
    console.warn(`[DevDox] Second draft failed, keeping the first: ${err.message}`);
    return first;
  }
  // Keep everything that ever passed, and report only the last round's failures.
  return {
    ...second,
    claims: withoutEchoes([...first.claims.filter((c) => c.ok), ...second.claims]),
    guards: withoutRepeats(
      dedupe([...first.guards.filter((g) => g.proof.verdict !== "rejected"), ...second.guards]),
      mined
    ),
  };
}

/** Drops rules that say the same as another one. The LLM's wording wins over "this was removed". */
function withoutRepeats(guards: CheckedGuard[], mined: GuardDraft[]): CheckedGuard[] {
  const isMined = (g: CheckedGuard) => mined.includes(g.draft);
  const moduleOf = (g: CheckedGuard) => (g.draft.rule.kind === "forbid_import" ? g.draft.rule.module : null);
  const drafted = new Set(guards.filter((g) => !isMined(g) && g.proof.verdict !== "rejected").map(moduleOf));
  const kept = guards.filter((g) => !isMined(g) || !drafted.has(moduleOf(g)));
  // Without the import there is nothing to call, so "no moment()" adds nothing to "no import of moment".
  const banned = new Set(kept.filter((g) => g.proof.verdict === "proven").map(moduleOf));
  return kept.filter((g) => g.draft.rule.kind !== "forbid_call" || !banned.has(g.draft.rule.callee.split(".")[0]));
}

const sameText = (a: string, b: string) => bare(a) === bare(b);
const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** The same sentence under two headings is only true of one of them, and "decision" is the safe one. */
function uniqueClaims(claims: Claim[]): Claim[] {
  const rank = (c: Claim) => (c.section === "decision" ? 0 : 1);
  return claims.filter(
    (c, i) => !claims.some((o, j) => j !== i && sameText(o.text, c.text) && (rank(o) < rank(c) || (rank(o) === rank(c) && j < i)))
  );
}

/** Drops a sentence that says nearly the same as an earlier one in its section. */
function withoutEchoes(claims: CheckedClaim[]): CheckedClaim[] {
  const kept: CheckedClaim[] = [];
  for (const c of claims) {
    const echo = kept.some(
      (k) =>
        k.ok &&
        k.claim.section === c.claim.section &&
        Math.max(supportOf(c.claim.text, k.claim.text), supportOf(k.claim.text, c.claim.text)) >= 0.8
    );
    if (!echo) kept.push(c);
  }
  return kept;
}

function dedupe(guards: CheckedGuard[]): CheckedGuard[] {
  const seen = new Set<string>();
  return guards.filter((g) => {
    const { kind, scope, except, ...rest } = g.draft.rule;
    const key = JSON.stringify([kind, rest, [...scope].sort(), [...except].sort()]);
    return !seen.has(key) && !!seen.add(key);
  });
}
