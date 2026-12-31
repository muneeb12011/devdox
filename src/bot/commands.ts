import { readDecisions } from "../proof/record";
import { fetchDecisionTree } from "../lib/github";
import { describeRule } from "../proof/rules";
import { getInstallationAuth, recordMerged, reviewPullRequest } from "./handler";

const HELP = `## DevDox commands

| Command | What it does |
|---|---|
| \`@devdox check\` | Checks this PR against the recorded decisions again |
| \`@devdox regenerate\` | Drafts and verifies this PR's decision record again |
| \`@devdox decisions\` | Lists every rule enforced in this repository |

In the PR description:
- \`Supersedes: D-42\` on its own line replaces an earlier decision
- \`[force-adr]\` drafts a record even for a small change
- \`[skip-docs]\` skips the record. Past decisions are still checked.`;

export async function handleCommentCreated({ payload }: { payload: any }) {
  const command = (payload.comment.body || "").match(/^\s*@devdox(?:[ \t]+(\w+))?/m);
  if (!command || payload.comment.user.type === "Bot" || !payload.installation?.id) return;

  const owner = payload.repository.owner.login;
  const repo = payload.repository.name;
  const issue_number = payload.issue.number;
  const { octokit } = await getInstallationAuth(payload.installation.id);
  const reply = (body: string) => octokit.issues.createComment({ owner, repo, issue_number, body });
  const name = (command[1] ?? "help").toLowerCase();

  try {
    if (name === "decisions" || name === "status") {
      const tree = await fetchDecisionTree(octokit, owner, repo, payload.repository.default_branch);
      const rows = readDecisions(tree)
        .decisions.filter((d) => d.status === "accepted")
        .flatMap((d) => d.guards.map((g) => `| ${g.id} | ${g.statement.replace(/\|/g, "\\|")} | ${describeRule(g.rule).replace(/\|/g, "\\|")} |`));
      await reply(rows.length ? `| Rule | Decision | Check |\n|---|---|---|\n${rows.join("\n")}` : "No rules are enforced in this repository yet.");
    } else if (name === "check" || name === "regenerate") {
      if (!payload.issue.pull_request) return void (await reply("This command only works on pull requests."));
      const mode = name === "regenerate" ? "fresh" : "cached";
      if (!payload.issue.pull_request.merged_at) await reviewPullRequest(octokit, owner, repo, issue_number, mode);
      // Rewriting a saved record changes the repository, so it takes write access.
      else if (["OWNER", "MEMBER", "COLLABORATOR"].includes(payload.comment.author_association)) {
        await recordMerged(octokit, owner, repo, issue_number, mode);
      } else await reply("This PR is merged, so only a collaborator can change its record.");
    } else {
      await reply(HELP);
    }
  } catch (err: any) {
    console.error(`[DevDox] Command "${name}" failed: ${err.message}`);
    await reply(`\`@devdox ${name}\` failed. Please try again in a minute.`).catch(() => {});
  }
}
