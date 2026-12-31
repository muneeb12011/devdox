// src/proof/record.ts
// Decision records are Markdown for people, with one JSON block for DevDox.
import { CheckedClaim } from "./claims";
import { describeRule } from "./rules";
import { Tree } from "./tree";
import { DECISIONS_DIR } from "./rules";
import { Decision, DecisionSchema, Evidence, GuardDraft, Proof, Section, SECTIONS } from "./types";

const FENCE = /```devdox-decision\r?\n([\s\S]*?)\r?\n```/;

const HEADINGS: Record<Section, string> = {
  problem: "Problem",
  decision: "Decision",
  alternative: "Alternatives considered",
  consequence: "Consequences",
  risk: "Risks",
};

export interface CheckedGuard {
  draft: GuardDraft;
  proof: Proof;
}

export interface Analysis {
  title: string;
  source: string;
  base: string;
  head: string;
  evidence: Evidence[];
  claims: CheckedClaim[];
  guards: CheckedGuard[];
}

export const provenGuards = (a: Analysis) => a.guards.filter((g) => g.proof.verdict !== "rejected");

/** A record is only worth keeping when it states a decision that holds up. */
export const isWorthRecording = (a: Analysis) =>
  provenGuards(a).length > 0 || a.claims.some((c) => c.ok && c.claim.section === "decision");

export function toDecision(id: string, a: Analysis): Decision {
  return {
    version: 1,
    id,
    title: a.title,
    status: "accepted",
    source: a.source,
    base: a.base,
    head: a.head,
    guards: provenGuards(a).map(({ draft, proof }, i) => ({
      id: `${id}.${i + 1}`,
      statement: draft.statement,
      rule: draft.rule,
      verdict: proof.verdict as "proven" | "ratchet",
      before: proof.before,
      after: proof.after,
      remaining: proof.remaining,
    })),
  };
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const inline = (s: string) => `\`${oneLine(s).replace(/`/g, "'")}\``;

function receipt(claim: CheckedClaim["claim"], evidence: Evidence[]): string {
  return claim.citations
    .map(({ evidence: id, quote }) => {
      const e = evidence.find((x) => x.id === id)!;
      // Tickets and chat are often private, while the PR may be public.
      if (e.kind === "jira" || e.kind === "linear" || e.kind === "slack") return `${e.label} (quote checked, kept private)`;
      const short = oneLine(quote).slice(0, 180);
      return e.kind === "diff" ? `\`${e.label}\`: ${inline(short)}` : `${e.label}: “${short}”`;
    })
    .join("; ");
}

export function renderClaims(a: Analysis): string {
  return SECTIONS.map((section) => {
    const rows = a.claims.filter((c) => c.ok && c.claim.section === section);
    if (!rows.length) {
      return section === "problem" || section === "decision" ? `## ${HEADINGS[section]}\n\n_Not stated in this PR._` : "";
    }
    const body = rows.map((c) => `- ${oneLine(c.claim.text)}\n  <br><sub>${receipt(c.claim, a.evidence)}</sub>`).join("\n");
    return `## ${HEADINGS[section]}\n\n${body}`;
  })
    .filter(Boolean)
    .join("\n\n");
}

export function renderGuards(a: Analysis): string {
  return provenGuards(a)
    .map(({ draft, proof }) => {
      const mark = proof.verdict === "proven" ? "Proven" : "Ratchet";
      const eg = proof.example ? `\n  <br><sub>Before: \`${proof.example.file}:${proof.example.line}\` ${inline(proof.example.snippet)}</sub>` : "";
      return `- **${mark}:** ${oneLine(draft.statement)}\n  <br>${describeRule(draft.rule)}\n  <br>${proof.reason}${eg}`;
    })
    .join("\n");
}

export function renderRecord(id: string, a: Analysis): string {
  const decision = toDecision(id, a);
  const guards = decision.guards.length ? `\n\n## Enforced rules\n\n${renderGuards(a)}` : "";
  return `# ${id}: ${oneLine(a.title)}

Status: accepted
Source: ${a.source}

${renderClaims(a)}${guards}

<details>
<summary>Data that DevDox reads</summary>

${block(decision)}

</details>
`;
}

const block = (d: Decision) => "```devdox-decision\n" + JSON.stringify(d, null, 2) + "\n```";

export function parseRecord(markdown: string): Decision | null {
  const m = markdown.match(FENCE);
  if (!m) return null;
  return DecisionSchema.parse(JSON.parse(m[1]));
}

export function markSuperseded(markdown: string, by: string): string {
  const d = parseRecord(markdown);
  if (!d) throw new Error("Not a DevDox decision record");
  const next: Decision = { ...d, status: "superseded", supersededBy: by };
  return markdown.replace(FENCE, () => block(next)).replace(/^Status: .*$/m, () => `Status: superseded by ${by}`);
}

export interface StoredDecision extends Decision {
  path: string;
}

export function readDecisions(tree: Tree): { decisions: StoredDecision[]; broken: { path: string; error: string }[] } {
  const paths = tree.paths.filter((p) => p.startsWith(`${DECISIONS_DIR}/`) && p.endsWith(".md"));
  tree.load(paths);
  const decisions: StoredDecision[] = [];
  const broken: { path: string; error: string }[] = [];
  for (const path of paths) {
    try {
      const d = parseRecord(tree.read(path)?.text ?? "");
      if (d) decisions.push({ ...d, path });
    } catch (err: any) {
      broken.push({ path, error: String(err.message).split("\n")[0] });
    }
  }
  return { decisions, broken };
}

export function recordPath(id: string, title: string, date: string): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 50).replace(/^-+|-+$/g, "");
  return `${DECISIONS_DIR}/${date}-${slug || "decision"}-${id.toLowerCase()}.md`;
}
