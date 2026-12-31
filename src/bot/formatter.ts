import { CheckResult } from "../proof/check";
import { Analysis, isWorthRecording, renderClaims, renderGuards } from "../proof/record";
import { describeRule } from "../proof/rules";

/** Lets DevDox find its own comment and update it instead of adding another. */
export const MARKER = "<!-- devdox:report -->";
const MAX_LISTED = 5;

export interface Report {
  check: CheckResult;
  analysis: Analysis | null;
  blobUrl: string; // https://github.com/o/r/blob/<head>
  recordsUrl: string; // https://github.com/o/r/blob/<base branch>
  note?: string;
}

export function formatCheck(r: Report): string {
  const { check } = r;
  const parts: string[] = [];

  for (const { decision, guard, violations } of check.findings) {
    const places = violations
      .slice(0, MAX_LISTED)
      .map((v) => `- [\`${v.file}:${v.line}\`](${r.blobUrl}/${encodeURI(v.file)}#L${v.line}) \`${v.snippet.replace(/`/g, "'")}\``);
    if (violations.length > MAX_LISTED) places.push(`- and ${violations.length - MAX_LISTED} more`);
    parts.push(
      `### ❌ This breaks [${decision.id}: ${decision.title}](${r.recordsUrl}/${decision.path})\n\n` +
        `**${guard.statement}** (${describeRule(guard.rule)})\n\n${places.join("\n")}\n\n` +
        `Decided in ${decision.source}. If this change is meant to replace that decision, add this line to the PR description:\n\n` +
        `\`\`\`\nSupersedes: ${decision.id}\n\`\`\``
    );
  }
  for (const { decision, how } of check.tampered) {
    parts.push(`### ❌ This ${how} ${decision.id}\n\nAdd \`Supersedes: ${decision.id}\` to the PR description if that is intended.`);
  }
  for (const b of check.broken) parts.push(`### ⚠️ \`${b.path}\` can't be read\n\n${b.error}`);
  for (const { decision } of check.superseded) parts.push(`🔁 This PR replaces **${decision.id}: ${decision.title}**.`);
  if (check.ok && check.checked) {
    parts.push(`✅ Follows all ${check.checked} enforced ${check.checked === 1 ? "rule" : "rules"} in this repository.`);
  }
  return parts.join("\n\n");
}

export function formatReport(r: Report): string {
  const parts = [MARKER, "## DevDox", formatCheck(r)];
  if (r.analysis && isWorthRecording(r.analysis)) {
    const guards = renderGuards(r.analysis);
    parts.push(
      `---\n\n### Decision record for this PR\n\n${renderClaims(r.analysis).replace(/^## /gm, "#### ")}`,
      guards && `#### Rules this PR proves\n\nEach one was run on the code before and after this PR. They are enforced once it merges.\n\n${guards}`
    );
  } else if (r.analysis) {
    parts.push("Nothing in this PR could be verified as an architecture decision, so nothing will be recorded.");
  }
  if (r.analysis) parts.push(droppedItems(r.analysis));
  if (r.note) parts.push(r.note);
  parts.push("<sub>`@devdox help` lists the commands.</sub>");
  return parts.filter(Boolean).join("\n\n");
}

/** Shows what the AI said and DevDox refused, so that the filter can be judged. */
function droppedItems(a: Analysis): string {
  const rows = [
    ...a.claims.filter((c) => !c.ok).map((c) => `- ${c.claim.text.replace(/\s+/g, " ")}\n  <br><sub>${c.reason}</sub>`),
    ...a.guards
      .filter((g) => g.proof.verdict === "rejected")
      .map((g) => `- Rule: ${describeRule(g.draft.rule)}\n  <br><sub>${g.proof.reason}</sub>`),
  ];
  return rows.length
    ? `<details>\n<summary>${rows.length} AI ${rows.length === 1 ? "statement" : "statements"} dropped for lack of proof</summary>\n\n${rows.join("\n")}\n\n</details>`
    : "";
}
