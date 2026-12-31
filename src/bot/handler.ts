// src/bot/handler.ts
import { getCache, setCache } from "../lib/cache";
import { fetchPullRequest, PullRequestData } from "../lib/github";
import { checkDecisions, CheckResult } from "../proof/check";
import { Analysis, isWorthRecording, markSuperseded, readDecisions, recordPath, renderRecord } from "../proof/record";
import { analyzePR } from "../services/analyzePR";
import { formatReport, MARKER } from "./formatter";

const STATUS_CONTEXT = "devdox/decisions";

export async function getInstallationAuth(installationId: number) {
  const { Octokit } = await import("@octokit/rest");
  const { createAppAuth } = await import("@octokit/auth-app");
  const privateKey = process.env.PRIVATE_KEY!.replace(/\\n/g, "\n").replace(/^"/, "").replace(/"$/, "").trim();
  const auth = createAppAuth({ appId: Number(process.env.APP_ID!), privateKey, installationId });
  const { token } = await auth({ type: "installation" });
  return { octokit: new Octokit({ auth: token }), token };
}

/** Registers every event DevDox reacts to. Used by Vercel and by the local server. */
export function registerHandlers(webhooks: any, onComment: (event: any) => Promise<void>) {
  webhooks.on(
    [
      "pull_request.opened",
      "pull_request.reopened",
      "pull_request.synchronize",
      "pull_request.edited",
      "pull_request.ready_for_review",
      "pull_request.closed",
    ],
    handlePullRequest
  );
  webhooks.on("issue_comment.created", onComment);
}

export async function handlePullRequest({ id, payload }: { id?: string; payload: any }) {
  const { action, pull_request: pr, repository, installation } = payload;
  const owner = repository.owner.login;
  const repo = repository.name;
  if (!installation?.id) return console.error("[DevDox] No installation ID in payload, skipping");
  if (action === "closed" && !pr.merged) return;
  if (action === "edited" && !payload.changes?.body && !payload.changes?.base) return;

  if (id) {
    if (await getCache(`delivery:${id}`)) return console.log(`[DevDox] Duplicate delivery ${id}, skipping`);
    await setCache(`delivery:${id}`, "1", 86400);
  }

  const { octokit } = await getInstallationAuth(installation.id);
  if (action === "closed") return recordMerged(octokit, owner, repo, pr.number);
  const wantsDraft = ["opened", "reopened", "ready_for_review"].includes(action);
  await reviewPullRequest(octokit, owner, repo, pr.number, wantsDraft ? "fresh" : "cached");
}

/** Checks an open PR against past decisions, then drafts its own record. */
export async function reviewPullRequest(octokit: any, owner: string, repo: string, number: number, mode: "fresh" | "cached") {
  const data = await fetchPullRequest(octokit, owner, repo, number);
  const check = checkDecisions({
    trusted: data.trusted,
    base: data.base.tree,
    head: data.head.tree,
    renames: data.renames,
    description: data.pr.body || "",
  });
  // The check needs no LLM, so report it before anything slow or fallible starts.
  await setStatus(octokit, data, check);

  let analysis: Analysis | null = null;
  let note: string | undefined;
  if (!optedOut(data.pr) && !(data.pr.draft && mode === "fresh")) {
    try {
      analysis = await analyzePR(data, mode);
    } catch (err: any) {
      console.error(`[DevDox] Draft failed for PR #${number}: ${err.message}`);
      note = "The decision record could not be drafted this time. Comment `@devdox regenerate` to try again.";
    }
  }

  const hasNews = !!analysis || !!note || !check.ok || check.superseded.length > 0;
  await upsertComment(octokit, data, formatReport({ check, analysis, note, ...urls(data) }), hasNews);
}

/** Saves the record once the PR is merged. A PR that never merges decides nothing. */
export async function recordMerged(octokit: any, owner: string, repo: string, number: number, mode: "fresh" | "cached" = "cached") {
  const data = await fetchPullRequest(octokit, owner, repo, number);
  const branch = data.pr.base.ref;
  const id = `D-${number}`;
  const { decisions } = readDecisions(data.trusted);

  const { superseded } = checkDecisions({
    trusted: data.trusted,
    base: data.base.tree,
    head: data.head.tree,
    renames: data.renames,
    description: data.pr.body || "",
  });
  for (const { decision } of superseded) {
    await editFile(octokit, owner, repo, branch, decision.path, `docs: ${decision.id} is superseded by ${id} [skip ci]`, (old) =>
      old === null ? null : markSuperseded(old, id)
    );
  }

  if (optedOut(data.pr)) return;
  const analysis = (await analyzePR(data, mode)) ?? (mode === "cached" ? await analyzePR(data, "fresh") : null);
  if (!analysis || !isWorthRecording(analysis)) return console.log(`[DevDox] Nothing to record for PR #${number}`);

  const date = (data.pr.merged_at ?? new Date().toISOString()).split("T")[0];
  const path = decisions.find((d) => d.id === id)?.path ?? recordPath(id, data.pr.title, date);
  let note = `Saved as [\`${path}\`](https://github.com/${owner}/${repo}/blob/${branch}/${path}).`;
  try {
    await editFile(octokit, owner, repo, branch, path, `docs: record ${id} [skip ci]`, () => renderRecord(id, analysis));
  } catch (err: any) {
    console.error(`[DevDox] Could not save ${path}: ${err.message}`);
    note = `⚠️ This record could not be saved, so its rules are not enforced yet. Allow DevDox to push to \`${branch}\`, then comment \`@devdox check\`.`;
  }
  const check: CheckResult = { ok: true, checked: 0, findings: [], superseded, tampered: [], broken: [] };
  await upsertComment(octokit, data, formatReport({ check, analysis, note, ...urls(data) }), true);
}

const optedOut = (pr: any) => /\[(skip-docs|no-adr)\]/.test(pr.body || "");

const urls = (d: PullRequestData) => ({
  blobUrl: `https://github.com/${d.owner}/${d.repo}/blob/${d.head.sha}`,
  recordsUrl: `https://github.com/${d.owner}/${d.repo}/blob/${d.pr.base.ref}`,
});

async function setStatus(octokit: any, d: PullRequestData, check: CheckResult) {
  const problems = check.findings.length + check.tampered.length + check.broken.length;
  try {
    await octokit.repos.createCommitStatus({
      owner: d.owner,
      repo: d.repo,
      sha: d.head.sha,
      context: STATUS_CONTEXT,
      state: check.ok ? "success" : "failure",
      description: check.ok ? `Follows ${check.checked} enforced rules` : `Breaks ${problems} recorded ${problems === 1 ? "rule" : "rules"}`,
    });
  } catch (err: any) {
    // The app may not have the "Commit statuses" permission yet. The comment still says it all.
    console.warn(`[DevDox] Could not set the commit status: ${err.message}`);
  }
}

async function upsertComment(octokit: any, d: PullRequestData, body: string, mayCreate: boolean) {
  const target = { owner: d.owner, repo: d.repo };
  const comments = await octokit.paginate(octokit.issues.listComments, { ...target, issue_number: d.number, per_page: 100 });
  const mine = comments.find((c: any) => c.user?.type === "Bot" && c.body?.startsWith(MARKER));
  if (mine) await octokit.issues.updateComment({ ...target, comment_id: mine.id, body });
  else if (mayCreate) await octokit.issues.createComment({ ...target, issue_number: d.number, body });
}

async function editFile(
  octokit: any, owner: string, repo: string, branch: string, path: string, message: string,
  edit: (old: string | null) => string | null
) {
  let old: { sha: string; text: string } | null = null;
  try {
    const { data } = await octokit.repos.getContent({ owner, repo, path, ref: branch });
    old = { sha: data.sha, text: Buffer.from(data.content, "base64").toString("utf8") };
  } catch (err: any) {
    if (err.status !== 404) throw err;
  }
  const next = edit(old?.text ?? null);
  if (next === null || next === old?.text) return;
  await octokit.repos.createOrUpdateFileContents({
    owner, repo, path, branch, message,
    content: Buffer.from(next).toString("base64"),
    ...(old ? { sha: old.sha } : {}),
  });
}
