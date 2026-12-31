#!/usr/bin/env node
// src/cli/index.ts
// DevDox without GitHub. "check", "prove" and "history" need no network and no keys.
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname, join, resolve } from "path";
import { parseArgs } from "util";
import { parseDraft } from "../lib/llm";
import { analyze, certify } from "../proof/analyze";
import { checkDecisions } from "../proof/check";
import { buildEvidence } from "../proof/evidence";
import { prove, Renames } from "../proof/prove";
import { isWorthRecording, readDecisions, recordPath, renderRecord } from "../proof/record";
import { describeRule } from "../proof/rules";
import { countOverHistory } from "../proof/history";
import { git, gitTree, resolveCommit, workingTree } from "../proof/tree";
import { RuleSchema } from "../proof/types";

const HELP = `devdox: architecture decisions that are proven and enforced

  devdox check [--base main]             Check the working tree against recorded decisions
  devdox record <base> <head> [--save]   Draft and verify a decision from a change
         [--draft file.json]             Use a draft from any AI or person instead of Groq
         [--title T] [--body B]          Words of the PR, if the commits don't carry them
  devdox prove <base> <head> <rule>      Test one rule, given as JSON or a .json file
  devdox history [--limit 200]           Show when each rule held and which commit broke it

  --repo <path>   Repository to work on (default: current folder)
  --json          Print data instead of text (check, prove, history)

Exit codes: 0 fine, 1 a decision is broken or a rule is not proven, 2 something went wrong.`;

const renamesBetween = (repo: string, base: string, head?: string): Renames => {
  const parts = git(repo, ["diff", "--name-status", "-z", "-M", "--diff-filter=R", base, ...(head ? [head] : []), "--"]).toString("utf8").split("\0");
  const renames: Renames = new Map();
  for (let i = 0; i + 2 < parts.length; i += 3) renames.set(parts[i + 2], parts[i + 1]);
  return renames;
};

async function main(): Promise<number> {
  const { values: o, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      repo: { type: "string", default: "." },
      base: { type: "string" },
      draft: { type: "string" },
      title: { type: "string" },
      body: { type: "string" },
      limit: { type: "string", default: "200" },
      save: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const [command, ...args] = positionals;
  if (o.help || !command) {
    console.log(HELP);
    return o.help ? 0 : 2;
  }
  const repo = git(resolve(o.repo!), ["rev-parse", "--show-toplevel"]).toString().trim();
  const need = (n: number) => {
    if (args.length !== n) throw new Error(`"${command}" takes ${n} arguments. See devdox --help.`);
  };

  switch (command) {
    case "check": {
      need(0);
      const head = workingTree(repo);
      const base = o.base ? git(repo, ["merge-base", resolveCommit(repo, o.base), "HEAD"]).toString().trim() : null;
      const result = checkDecisions({
        head,
        trusted: o.base ? gitTree(repo, resolveCommit(repo, o.base)) : head,
        base: base ? gitTree(repo, base) : undefined,
        renames: base ? renamesBetween(repo, base) : undefined,
        description: base ? git(repo, ["log", "--format=%B", `${base}..HEAD`]).toString("utf8") : "",
      });
      if (o.json) console.log(JSON.stringify(result, null, 2));
      else {
        for (const { decision, guard, violations } of result.findings) {
          console.log(`\n✗ ${guard.id} ${guard.statement}`);
          for (const v of violations) console.log(`    ${v.file}:${v.line}  ${v.snippet}`);
          console.log(`  decided in ${decision.source}\n  recorded in ${decision.path}`);
        }
        for (const t of result.tampered) console.log(`\n✗ This ${t.how} ${t.decision.id} without a "Supersedes: ${t.decision.id}" line in a commit message.`);
        for (const b of result.broken) console.log(`\n✗ ${b.path} can't be read: ${b.error}`);
        console.log(result.ok ? `✓ ${result.checked} enforced rules hold.` : "");
      }
      return result.ok ? 0 : 1;
    }

    case "prove": {
      need(3);
      const [base, head] = [resolveCommit(repo, args[0]), resolveCommit(repo, args[1])];
      const rule = RuleSchema.parse(JSON.parse(args[2].trim().startsWith("{") ? args[2] : readFileSync(args[2], "utf8")));
      const proof = prove(rule, gitTree(repo, base), gitTree(repo, head), renamesBetween(repo, base, head));
      if (o.json) console.log(JSON.stringify(proof, null, 2));
      else {
        console.log(`${proof.verdict.toUpperCase()}  ${describeRule(rule)}\n${proof.reason}`);
        if (proof.example) console.log(`  ${proof.example.file}:${proof.example.line}  ${proof.example.snippet}`);
      }
      return proof.verdict === "rejected" ? 1 : 0;
    }

    case "record": {
      need(2);
      const [base, head] = [resolveCommit(repo, args[0]), resolveCommit(repo, args[1])];
      const commits = git(repo, ["log", "-z", "--reverse", "--format=%H%n%B", `${base}..${head}`])
        .toString("utf8").split("\0").filter(Boolean)
        .map((c) => ({ sha: c.slice(0, 40), message: c.slice(41) }));
      const names = git(repo, ["diff", "--name-only", "-z", base, head, "--"]).toString("utf8").split("\0").filter(Boolean);
      const patches = git(repo, ["diff", "-U2", "--no-color", "--no-ext-diff", base, head, "--"]).toString("utf8").split(/^diff --git /m).slice(1);
      const title = o.title ?? commits.at(-1)?.message.split("\n")[0] ?? "Untitled change";
      const subject = {
        title,
        source: `commits ${base.slice(0, 7)}..${head.slice(0, 7)}`,
        base: { sha: base, tree: gitTree(repo, base) },
        head: { sha: head, tree: gitTree(repo, head) },
        renames: renamesBetween(repo, base, head),
        evidence: buildEvidence({
          title,
          body: o.body ?? "",
          commits,
          files: names.map((filename, i) => ({ filename, patch: patches[i]?.slice(Math.max(0, patches[i].indexOf("\n@@") + 1)) })),
        }),
      };
      let analysis;
      if (o.draft) analysis = certify(subject, parseDraft(readFileSync(o.draft, "utf8")));
      else {
        require("dotenv").config({ quiet: true });
        if (!process.env.GROQ_API_KEY) throw new Error("Set GROQ_API_KEY, or pass --draft with a draft from another AI.");
        analysis = await analyze(subject, (await import("../lib/llm")).draftWithLLM);
      }
      for (const c of analysis.claims.filter((c) => !c.ok)) console.error(`dropped: ${c.claim.text}\n    ${c.reason}`);
      for (const g of analysis.guards.filter((g) => g.proof.verdict === "rejected")) console.error(`dropped rule: ${describeRule(g.draft.rule)}\n    ${g.proof.reason}`);
      if (!isWorthRecording(analysis)) {
        console.error("Nothing in this change could be verified as a decision.");
        return 1;
      }
      const id = `D-${head.slice(0, 7)}`;
      const markdown = renderRecord(id, analysis);
      if (!o.save) console.log(markdown);
      else {
        const path = recordPath(id, title, git(repo, ["show", "-s", "--format=%cs", head]).toString().trim());
        mkdirSync(dirname(join(repo, path)), { recursive: true });
        writeFileSync(join(repo, path), markdown);
        console.log(`Saved ${path}`);
      }
      return 0;
    }

    case "history": {
      need(0);
      const limit = Number(o.limit);
      if (!Number.isInteger(limit) || limit < 1) throw new Error("--limit must be a whole number above 0");
      const { decisions } = readDecisions(workingTree(repo));
      const log = git(repo, ["log", "--first-parent", "-n", String(limit), "--format=%H%x09%cs%x09%s", "HEAD"])
        .toString("utf8").trim().split("\n").reverse()
        .map((l) => { const [sha, date, ...s] = l.split("\t"); return { sha, date, subject: s.join("\t") }; });
      const allCounts = countOverHistory(repo, log.map((c) => c.sha), decisions.flatMap((d) => d.guards.map((g) => g.rule)));
      let n = 0;
      const report = decisions.flatMap((d) =>
        d.guards.map((g) => {
          const counts = allCounts[n++];
          const start = log.findIndex((c) => c.sha === d.head);
          const allowed = Object.values(g.remaining).reduce((a, b) => a + b, 0);
          const brokenBy = log.filter((_c, i) => start >= 0 && i > start && counts[i] > Math.max(counts[i - 1], allowed));
          return { id: g.id, statement: g.statement, status: d.status, now: counts.at(-1), counts, brokenBy };
        })
      );
      if (o.json) console.log(JSON.stringify({ commits: log, rules: report }, null, 2));
      else if (!report.length) console.log("No recorded rules yet.");
      else for (const r of report) {
        console.log(`\n${r.id} ${r.statement}${r.status === "superseded" ? " (superseded)" : ""}`);
        console.log(`  ${sparkline(r.counts)}  ${r.counts[0]} violations ${log.length} commits ago, ${r.now} now`);
        for (const c of r.brokenBy) console.log(`  ✗ broken by ${c.sha.slice(0, 7)} on ${c.date}: ${c.subject}`);
      }
      return report.some((r) => r.brokenBy.length && r.status === "accepted") ? 1 : 0;
    }

    default:
      throw new Error(`Unknown command "${command}". See devdox --help.`);
  }
}

/** Zero is a dot, so that "never broken" looks different from "rarely broken". */
function sparkline(counts: number[]): string {
  const width = 60;
  const step = Math.max(1, counts.length / width);
  const max = Math.max(...counts, 1);
  let out = "";
  for (let i = 0; i < counts.length; i += step) {
    const n = Math.max(...counts.slice(Math.floor(i), Math.max(Math.floor(i) + 1, Math.floor(i + step))));
    out += n === 0 ? "·" : "▁▂▃▄▅▆▇█"[Math.ceil((n / max) * 8) - 1];
  }
  return out;
}

main().then(
  (code) => (process.exitCode = code),
  (err) => {
    console.error(`devdox: ${err.message}`);
    process.exitCode = 2;
  }
);
