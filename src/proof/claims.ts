// src/proof/claims.ts
// Decides which sentences an LLM wrote may appear in a decision record.
import { Claim, Evidence } from "./types";

export interface CheckedClaim {
  claim: Claim;
  ok: boolean;
  reason: string;
}

/** Share of a claim's meaningful words that its cited evidence must contain. */
export const MIN_SUPPORT = 0.5;
const MIN_QUOTE_CHARS = 10;

const STOPWORDS = new Set(
  ("a an and are as at be because been but by can could did do does for from had has have if in into is it its " +
    "more no not of on or our over so than that the their them then there these they this to up us use used uses using " +
    "was we were what when which while who why will with without would you your chose choose choosing decided instead " +
    "rather pr change changes changed code project team").split(" ")
);

const normalize = (s: string) =>
  s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[‐-―]/g, "-").replace(/\s+/g, " ").trim();

/** Diff markers are not part of what somebody wrote. */
const readable = (e: Evidence) => (e.kind === "diff" ? e.text.replace(/^[+\- ]/gm, "") : e.text);

const stem = (w: string) =>
  w.length > 4 ? w.replace(/(ations?|ating|ated|ates?|ings?|ied|ies|ed|es|s|e)$/, "") : w;

const words = (s: string) => normalize(s).match(/[\p{L}\p{N}]+/gu) ?? [];

export function supportOf(claim: string, evidence: string): number {
  const have = new Set(words(evidence).map(stem));
  const need = [...new Set(words(claim).filter((w) => w.length > 1 && !STOPWORDS.has(w)).map(stem))];
  return need.length ? need.filter((w) => have.has(w)).length / need.length : 0;
}

/** Numbers, identifiers and names: the details an LLM most often makes up. */
export function specificsOf(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/`([^`]+)`/g)) found.add(m[1]);
  for (const m of text.matchAll(/\b\d+(?:[.,]\d+)*\b/g)) found.add(m[0]);
  for (const m of text.matchAll(/\b[A-Za-z]+(?:[_.][A-Za-z0-9]+)+\b|\b[a-z]+[A-Z]\w*\b|\b[A-Z][a-z]+[A-Z]\w*\b|\b[A-Z]{2,}\b/g)) found.add(m[0]);
  // A capital letter in the middle of a sentence marks a name, such as Redis.
  for (const m of text.matchAll(/(?<=[a-z0-9,;)] )[A-Z][a-z]+\b/g)) found.add(m[0]);
  return [...found];
}

export function checkClaim(claim: Claim, evidence: Evidence[]): CheckedClaim {
  const reject = (reason: string): CheckedClaim => ({ claim, ok: false, reason });
  // "Resolves #1736" is true, but it is not a sentence about a decision.
  if ((claim.text.match(/\p{L}{2,}/gu) ?? []).length < 4) return reject("It is too short to say anything.");
  if (!claim.citations.length) return reject("It cites no evidence.");

  const cited: Evidence[] = [];
  for (const { evidence: id, quote } of claim.citations) {
    const source = evidence.find((e) => e.id === id);
    if (!source) return reject(`It cites ${id}, which does not exist.`);
    const q = normalize(quote);
    const whole = normalize(readable(source));
    // A short title or commit message may be quoted in full.
    if (q.length < MIN_QUOTE_CHARS && q !== whole) return reject("Its quote is too short to prove anything.");
    if (!whole.includes(q)) return reject(`Its quote does not appear in ${source.label}.`);
    cited.push(source);
  }

  // Code shows what changed. Only a person's words can show why.
  if ((claim.section === "problem" || claim.section === "alternative") && cited.every((e) => e.kind === "diff")) {
    return reject("It explains a reason, but cites only code. Nobody wrote that reason down.");
  }

  const everything = normalize(evidence.map(readable).join("\n"));
  const invented = specificsOf(claim.text).find((s) => !everything.includes(normalize(s)));
  if (invented) return reject(`It mentions "${invented}", which appears nowhere in this PR.`);

  const support = supportOf(claim.text, cited.map((e) => `${e.label}\n${readable(e)}`).join("\n"));
  if (support < MIN_SUPPORT) {
    return reject(`Only ${Math.round(support * 100)}% of its wording is backed by what it cites.`);
  }
  return { claim, ok: true, reason: "Quote found." };
}

export const checkClaims = (claims: Claim[], evidence: Evidence[]) => claims.map((c) => checkClaim(c, evidence));
