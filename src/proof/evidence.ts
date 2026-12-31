// src/proof/evidence.ts
import { Evidence, EvidenceKind } from "./types";

export interface EvidenceInput {
  title: string;
  body: string;
  commits: { sha: string; message: string }[];
  files: { filename: string; patch?: string }[];
  jira?: string[];
  linear?: string[];
  slack?: string[];
}

const MAX_PATCH = 1500;
/** Kept small by default because Groq's free tier limits tokens per minute. */
const MAX_TOTAL = Number(process.env.DEVDOX_MAX_EVIDENCE_CHARS) || 10000;
const NOISE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|dist\/|build\/)|\.(min\.js|snap|svg|map)$/;

/** Gives everything the LLM may rely on a number, so that it can be held to it. */
export function buildEvidence(input: EvidenceInput): Evidence[] {
  const list: Evidence[] = [];
  let room = MAX_TOTAL;
  const add = (kind: EvidenceKind, label: string, text: string, max: number) => {
    const clean = text.replace(/\r/g, "").trim().slice(0, Math.min(max, room));
    if (!clean) return;
    room -= clean.length;
    list.push({ id: `E${list.length + 1}`, kind, label, text: clean });
  };

  add("title", "the PR title", input.title, 300);
  // Template comments and flags are instructions, not reasons.
  add("description", "the PR description", input.body.replace(/<!--[\s\S]*?-->/g, ""), 3500);
  for (const t of input.jira ?? []) add("jira", `Jira ${t.match(/[A-Z]+-\d+/)?.[0] ?? "ticket"}`, t, 1500);
  for (const t of input.linear ?? []) add("linear", `Linear ${t.match(/[A-Z]+-\d+/)?.[0] ?? "issue"}`, t, 1500);
  for (const t of input.slack ?? []) add("slack", "a Slack message", t, 400);
  for (const c of input.commits.slice(0, 20)) add("commit", `commit ${c.sha.slice(0, 7)}`, c.message, 1000);

  // The LLM drafts from words and from measurements (mine.ts). Source code stays
  // out of its prompt unless whoever hosts DevDox turns this on.
  if (process.env.DEVDOX_SEND_DIFFS !== "true") return list;
  const files = input.files.filter((f) => f.patch && !NOISE.test(f.filename));
  for (const f of files) add("diff", f.filename, f.patch!, MAX_PATCH);
  return list;
}
