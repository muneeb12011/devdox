// eval/run.ts
// Runs DevDox on real merged pull requests, and reports what the AI drafted
// against what survived the checks. Read-only: it posts and saves nothing.
//   npm run eval                 the PRs in eval/prs.json
//   npm run eval -- <pr-url>...  other PRs
// Public PRs need no GitHub token. Set EVAL_GITHUB_TOKEN if you hit the hourly limit.
import * as dotenv from "dotenv";
dotenv.config({ override: true, quiet: true });
// The benchmark must not touch the live app's cache or private context.
for (const k of ["REDIS_URL", "REDIS_TOKEN", "JIRA_BASE_URL", "LINEAR_API_KEY", "SLACK_BOT_TOKEN", "GITHUB_TOKEN"]) delete process.env[k];

import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { createOctokit, fetchPullRequest, parsePullUrl } from "../src/lib/github";
import { draftWithLLM } from "../src/lib/llm";
import { analyze } from "../src/proof/analyze";
import { buildEvidence } from "../src/proof/evidence";
import { renderRecord } from "../src/proof/record";
import { describeRule } from "../src/proof/rules";

async function main() {
  const args = process.argv.slice(2);
  const urls: string[] = args.length ? args : JSON.parse(readFileSync(join(__dirname, "prs.json"), "utf8"));
  const out = join(__dirname, "results");
  mkdirSync(out, { recursive: true });
  const octokit = await createOctokit(process.env.EVAL_GITHUB_TOKEN);
  // Downloads start now and run while the LLM is rate limited.
  const fetched = urls.map((u) => {
    const { owner, repo, number } = parsePullUrl(u);
    const started = Date.now();
    const data = fetchPullRequest(octokit, owner, repo, number).then((d) => ({ d, ms: Date.now() - started }));
    data.catch(() => {});
    return data;
  });

  for (const [i, url] of urls.entries()) {
    // Groq's free tier allows about one PR per half minute.
    if (i) await new Promise((r) => setTimeout(r, Number(process.env.EVAL_PAUSE_MS ?? 30000)));
    try {
      const { d, ms } = await fetched[i];
      const started = Date.now();
      const evidence = buildEvidence({
        title: d.pr.title,
        body: d.pr.body || "",
        commits: d.commits.map((c) => ({ sha: c.sha, message: c.commit.message })),
        files: d.files,
      });
      const a = await analyze({ title: d.pr.title, source: url, base: d.base, head: d.head, renames: d.renames, evidence }, draftWithLLM);
      const name = `${d.owner}-${d.repo}-${d.number}`;
      const summary = {
        url,
        title: d.pr.title,
        files: d.head.tree.paths.length,
        fetchMs: ms,
        analyzeMs: Date.now() - started,
        claims: a.claims.map((c) => ({ ok: c.ok, section: c.claim.section, text: c.claim.text, reason: c.reason })),
        rules: a.guards.map((g) => ({ verdict: g.proof.verdict, rule: describeRule(g.draft.rule), before: g.proof.before, after: g.proof.after, reason: g.proof.reason })),
      };
      writeFileSync(join(out, `${name}.json`), JSON.stringify(summary, null, 2) + "\n");
      writeFileSync(join(out, `${name}.md`), renderRecord(`D-${d.number}`, a));
      console.log(`\n${url}\n  ${d.pr.title} (${summary.files} files, fetch ${ms} ms, analyze ${summary.analyzeMs} ms)`);
      for (const c of summary.claims) console.log(`  ${c.ok ? "✓" : "✗"} ${c.section}: ${c.text}${c.ok ? "" : `\n      ${c.reason}`}`);
      for (const r of summary.rules) console.log(`  ${r.verdict === "rejected" ? "✗" : "✓"} ${r.verdict.toUpperCase()} ${r.rule} (${r.before} → ${r.after})${r.verdict === "rejected" ? `\n      ${r.reason}` : ""}`);
    } catch (err: any) {
      console.log(`\n${url}\n  failed: ${err.message}`);
    }
  }
}
main();
