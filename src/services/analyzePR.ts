// src/services/analyzePR.ts
import { getCache, setCache } from "../lib/cache";
import { PullRequestData } from "../lib/github";
import { fetchJiraTickets, formatJiraContext } from "../lib/jira";
import { fetchLinearIssues, formatLinearContext } from "../lib/linear";
import { draftWithLLM } from "../lib/llm";
import { extractLinearIds, extractTicketIds } from "../lib/parser";
import { getSlackContext } from "../lib/slack";
import { checkIfTrivial } from "../lib/triviaCheck";
import { analyze, certify, Drafter, Subject } from "../proof/analyze";
import { buildEvidence } from "../proof/evidence";
import { Analysis } from "../proof/record";
import { Draft, Evidence } from "../proof/types";

/** A PR can stay open for weeks, and its draft is needed again when it merges. */
const DRAFT_TTL = 60 * 60 * 24 * 60;

interface StoredDraft {
  evidence: Evidence[];
  draft: Draft;
}

/**
 * `fresh` asks the LLM again. `cached` only re-checks the last draft against
 * the current code, which is free, and returns null when there is none.
 */
export async function analyzePR(
  data: PullRequestData,
  mode: "fresh" | "cached",
  drafter: Drafter = draftWithLLM
): Promise<Analysis | null> {
  const { pr, commits, files } = data;
  const key = `draft:v2:${data.owner}/${data.repo}:${data.number}`;
  const subject = (evidence: Evidence[]): Subject => ({
    title: pr.title,
    source: pr.html_url,
    base: data.base,
    head: data.head,
    renames: data.renames,
    evidence,
  });

  if (mode === "cached") {
    const stored = (await getCache(key)) as StoredDraft | null;
    return stored ? certify(subject(stored.evidence), stored.draft) : null;
  }

  const text = `${pr.title} ${pr.body || ""}`;
  const jiraIds = extractTicketIds(text);
  const linearIds = extractLinearIds(text);
  const [jira, linear, slack] = await Promise.all([
    fetchJiraTickets(jiraIds),
    fetchLinearIssues(linearIds),
    getSlackContext([...jiraIds, ...linearIds], pr.title),
  ]);

  const trivial = checkIfTrivial({
    prTitle: pr.title,
    prBody: pr.body || "",
    files,
    commits: commits.map((c) => c.commit.message),
    hasTicketContext: jira.length > 0 || linear.length > 0,
    hasSlack: slack.length > 0,
  });
  if (trivial.isTrivial && !text.includes("[force-adr]")) {
    console.log(`[DevDox] No LLM call for PR #${data.number}: ${trivial.reason}`);
    return null;
  }

  const evidence = buildEvidence({
    title: pr.title,
    body: pr.body || "",
    commits: commits.map((c) => ({ sha: c.sha, message: c.commit.message })),
    files,
    jira: formatJiraContext(jira),
    linear: formatLinearContext(linear),
    slack,
  });
  const analysis = await analyze(subject(evidence), drafter);
  const stored: StoredDraft = {
    evidence,
    draft: {
      claims: analysis.claims.filter((c) => c.ok).map((c) => c.claim),
      guards: analysis.guards.filter((g) => g.proof.verdict !== "rejected").map((g) => g.draft),
    },
  };
  await setCache(key, stored, DRAFT_TTL);
  return analysis;
}
