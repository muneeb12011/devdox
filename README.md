<div align="center">

<br/>

```
██████╗ ███████╗██╗   ██╗██████╗  ██████╗ ██╗  ██╗
██╔══██╗██╔════╝██║   ██║██╔══██╗██╔═══██╗╚██╗██╔╝
██║  ██║█████╗  ██║   ██║██║  ██║██║   ██║ ╚███╔╝ 
██║  ██║██╔══╝  ╚██╗ ██╔╝██║  ██║██║   ██║ ██╔██╗ 
██████╔╝███████╗ ╚████╔╝ ██████╔╝╚██████╔╝██╔╝ ██╗
╚═════╝ ╚══════╝  ╚═══╝  ╚═════╝  ╚═════╝ ╚═╝  ╚═╝
```

**Architecture decisions, proven against your code and enforced on every pull request.**

AI drafts. Code decides.

<br/>

[![Install on GitHub](https://img.shields.io/badge/⚡_Install_Free-0a0a0f?style=for-the-badge&logo=github&logoColor=white)](https://github.com/apps/devdox-ai/installations/new)
[![Live Demo](https://img.shields.io/badge/Live_Demo-c44b2b?style=for-the-badge)](https://devdox-nu.vercel.app)
[![License: MIT](https://img.shields.io/badge/License-MIT-4a6741?style=for-the-badge)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Deployed on Vercel](https://img.shields.io/badge/Deployed_on-Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white)](https://devdox-nu.vercel.app)
[![Powered by Groq](https://img.shields.io/badge/Powered_by-Groq-F55036?style=for-the-badge)](https://groq.com)

</div>

---

## The problem

Any AI agent can write an architecture decision record. Nobody checks whether it is true, and nobody reads it again.

DevDox had this problem itself. Its first version was given a pull request titled "Update README.md" and [wrote about](docs/decisions/2026-08-23-update-readme-md-pr60.md) "community feedback", "reduced support tickets" and three rejected alternatives. The pull request mentioned none of them.

So DevDox now treats the AI as a source of drafts, and nothing more.

## How it works

```
Pull request
   ↓
AI drafts      sentences, each with a quote      rules, each as data
   ↓                       ↓                              ↓
Code checks    is the quote really there?        does the rule FAIL on the code before this PR
               is every name and number real?     and PASS on the code after it?
   ↓                       ↓                              ↓
Merge          what survived is saved in docs/decisions/
   ↓
Every later pull request is held to it, without AI
```

**1. No quote, no claim.** Every sentence must quote the title, description, commits or tickets, word for word. A name or number that appears nowhere in the pull request gets the sentence deleted. If nobody wrote down a reason, the record says "Not stated in this PR".

**2. Red before, green after.** A rule such as "no import of `moment` in `src/**`" only counts if the pull request demonstrates it. DevDox runs it on the whole repository at both versions:

| Result | Before the PR | After the PR | What happens |
|---|---|---|---|
| **Proven** | broken | clean | enforced |
| **Ratchet** | broken | broken less, nothing new | enforced, and what is left may only shrink |
| **Rejected** | anything else | | deleted, and the AI gets one more try with the reason |

**3. Old decisions review new code.** When a later pull request breaks a rule, DevDox names the line, the decision and where it was made. To change your mind, write `Supersedes: D-42` in the description. The old record is then retired when the pull request merges.

**4. It sees what nobody wrote down.** DevDox counts imports, calls and layers on both sides of a pull request. A library that was fully removed becomes a rule even if the AI is offline.

## Results on real pull requests

I ran DevDox on seven merged pull requests: six library migrations from open source projects, picked by searching GitHub for them, and one of its own.

| Pull request | Files in repo | What DevDox proved (violations before → after) |
|---|---|---|
| [jaeger-ui #1738](https://github.com/jaegertracing/jaeger-ui/pull/1738) | 786 | **Proven:** no import of `moment` (8 → 0) |
| [Solana explorer #1021](https://github.com/solana-foundation/explorer/pull/1021) | 1,361 | **Proven:** no import of `moment` (2 → 0) or `react-moment` (3 → 0) |
| [OpenFGA js-sdk #366](https://github.com/openfga/js-sdk/pull/366) | 101 | **Proven:** no import of `axios` (6 → 0) |
| [care_fe #9116](https://github.com/ohcnetwork/care_fe/pull/9116) | 695 | **Proven:** no import of `lodash` (3 → 0) or `lodash-es` (12 → 0) |
| [Backstage #6159](https://github.com/backstage/backstage/pull/6159) | 4,801 | **Ratchet:** `moment` in plugins (6 → 2) and `dayjs` (12 → 3) |
| [mistica-web #856](https://github.com/Telefonica/mistica-web/pull/856) | 5,387 | **Ratchet:** `lodash` (6 → 2). It was removed from the library, but two story files still import it. |
| [DevDox #60](https://github.com/muneeb12011/devdox/pull/60) | 31 | **Nothing**, which is correct. The old version invented a full page for this one. |

In the same run, the AI also suggested four rules that were rejected, such as bans that covered only `src/`, where those projects have no code.

`devdox history` then replayed the jaeger-ui rule over 1,888 commits in 32 seconds on a laptop. Nobody has brought `moment` back.

Run it yourself with `npm run eval`. Full output, including everything that was dropped, is in [eval/results](eval/results).

## What a prompt can't do

- **The check uses no AI.** The same code always gets the same answer, and it costs nothing to run.
- **A pull request can't remove the rule it breaks.** Rules are read from the branch you merge into.
- **Rules can't run code.** They are plain data with six fixed kinds and no regular expressions, because the text they are drafted from can come from strangers.
- **Your source code is not sent to the AI.** It gets words and counts, such as "imports of moment: 8 before, 0 after".
- **Private quotes stay private.** Quotes from Jira, Linear and Slack are checked, but not printed.

## Compared with similar tools

| | Writes the record | Checks code against it | Tests that the rule is real |
|---|---|---|---|
| A prompt to an AI agent | yes | if asked, and answers vary | no |
| [cADR](https://github.com/yotpoltd/cadr), [git-adr](https://github.com/kaldiflow/git-adr) | yes | not described | not described |
| [Archgate](https://pypi.org/project/archgate/), [adrkit](https://github.com/mbeacom/adrkit/wiki) | with your agent or by hand | yes | not described |
| **DevDox** | yes | yes | yes, on the code before and after |

This is based on what each project said about itself in December 2026. The closest research I found is [PatchGuru](https://arxiv.org/abs/2602.05270), which infers behavior specifications from pull requests and validates them by running code.

## Limits

- A real quote does not make a conclusion right. The checks stop invented facts, not every wrong reading, so records are still worth a glance. In the care_fe run, "I was unable to check this code on the frontend" was filed as the problem being solved. The quote is real, but the heading is wrong.
- Rules read the syntax of JavaScript and TypeScript, and imports in Python. For other languages there are only exact text rules.
- Imports through path aliases such as `@/db` are not followed by layer rules.
- Very large repositories can take longer to download than the 60 seconds a Vercel function gets. The command line has no such limit.
- A pull request that adds something new without replacing anything proves no rule. DevDox records its decision but enforces nothing.

---

## Use it on GitHub

1. **[Install the GitHub App](https://github.com/apps/devdox-ai/installations/new)** and pick your repositories
2. Open a pull request
3. To block merges, make the `devdox/decisions` status required in your branch protection

| In a comment | |
|---|---|
| `@devdox check` | Check this pull request again |
| `@devdox regenerate` | Draft and verify its record again |
| `@devdox decisions` | List every enforced rule |

| In the description | |
|---|---|
| `Supersedes: D-42` | Replace an earlier decision. Must be a line of its own. |
| `[force-adr]` | Draft a record even for a small change |
| `[skip-docs]` or `[no-adr]` | No record. Past decisions are still checked. |

## Use it from the command line

`check`, `prove` and `history` need no network and no keys, so they also work in CI or as a guardrail for a coding agent.

```bash
git clone https://github.com/muneeb12011/devdox.git && cd devdox
npm install && npm run build && npm link

cd your-project
devdox prove HEAD~1 HEAD '{"kind":"forbid_import","module":"moment","scope":["src/**"]}'
devdox record HEAD~1 HEAD --save     # needs GROQ_API_KEY, or --draft file.json from any AI
devdox check --base main             # exit code 1 if a decision is broken
devdox history                       # which commit broke which rule
```

| Rule | Meaning |
|---|---|
| `forbid_import` | This module must not be imported here |
| `forbid_layer` | These files must not import those files |
| `forbid_call` | This function must not be called here |
| `require_call` | Every file here must call this function |
| `forbid_dependency` | This package must not be in `package.json` or `requirements.txt` |
| `forbid_text` | This exact text must not appear, in any language |

---

## Jira Integration

DevDox automatically detects Jira ticket references in your PR title or description (e.g. `JIRA-123`, `PROJ-456`) and fetches:

- Ticket summary and description
- Current status and priority
- Latest comments (up to 5)

DevDox quotes these to back up its claims, but never prints a private quote in the pull request.

**Setup:** Add these to your environment variables:

```dotenv
JIRA_BASE_URL=https://yourcompany.atlassian.net
JIRA_EMAIL=you@company.com
JIRA_API_TOKEN=your_atlassian_api_token
```

If these aren't set, DevDox skips Jira.

---

## Local development

You need Node.js 20 or newer, a [Groq](https://console.groq.com) API key and an [Upstash](https://upstash.com) Redis database. Both have free tiers.

### 1. Clone and install

```bash
git clone https://github.com/muneeb12011/devdox.git
cd devdox
npm install
npm test
```

### 2. Create a GitHub App

1. Go to [github.com/settings/apps/new](https://github.com/settings/apps/new)
2. Set **Webhook URL** to your smee.io channel (create one at [smee.io](https://smee.io))
3. Set **Webhook secret** to any string
4. Set permissions:
   - **Contents**: Read & Write
   - **Pull requests**: Read & Write
   - **Issues**: Write
   - **Commit statuses**: Read & Write
   - **Metadata**: Read (auto-selected)
5. Subscribe to events: `Pull request`, `Issue comment`
6. Click **Create GitHub App**
7. Generate and download the **private key** (`.pem` file)

### 3. Set up environment variables

```bash
cp .env.example .env
```

Fill in `.env`. The comments in the file explain each value.

### 4. Run locally

Open two terminals:

```bash
# Terminal 1: start the bot
npm run dev

# Terminal 2: forward GitHub webhooks to localhost
npx smee-client -u https://smee.io/your-channel -t http://localhost:3000/api/github/webhooks
```

Open a PR on any repo where DevDox is installed. Add `[force-adr]` to the PR description to guarantee an ADR is generated.

---

## Deployment

DevDox is deployed as a Vercel serverless function. The webhook handler lives at `api/github/webhooks.ts` and is automatically compiled by Vercel.

```bash
npx vercel --prod
```

After deploying, update your GitHub App webhook URL to:
```
https://your-app.vercel.app/api/github/webhooks
```

---

## Project structure

```
src/
├── proof/              # The engine. No network, no AI.
│   ├── claims.ts       # Is this sentence backed by a real quote?
│   ├── prove.ts        # Does this rule fail before and pass after?
│   ├── rules.ts        # Runs one rule on one snapshot of a repository
│   ├── facts.ts        # Imports and calls, read from the syntax tree
│   ├── mine.ts         # Measures what a change moved away from
│   ├── check.ts        # Holds a change to past decisions
│   ├── record.ts       # Reads and writes docs/decisions/*.md
│   ├── analyze.ts      # Draft, verify, retry once
│   └── tree.ts         # Snapshots from git, disk or a GitHub archive
├── bot/                # GitHub App: events, commands, comments
├── cli/                # The devdox command
├── lib/                # GitHub, Groq, Jira, Linear, Slack, Redis
└── services/           # Connects a pull request to the engine
api/github/webhooks.ts  # Vercel entry point
eval/                   # Benchmark on real pull requests
test/                   # npm test
```

## Troubleshooting

- **No status on the pull request:** give the app the **Commit statuses: Read & Write** permission, then accept it in [your installations](https://github.com/settings/installations).
- **No comment:** check the function logs in Vercel, and that the webhook URL ends in `/api/github/webhooks`.
- **The record is not saved after a merge:** the app needs **Contents: Read & Write**, and must be allowed to push to the branch.
- **Slack search fails with `not_allowed_token_type`:** `search:read` needs a user token (`xoxp-`), not a bot token.

---

## Contributing

PRs welcome. Open an issue first to discuss what you'd like to change.

---

## License

MIT © [muneeb12011](https://github.com/muneeb12011)

---

<div align="center">
  <strong>Built by <a href="https://github.com/muneeb12011">muneeb12011</a></strong>
  &nbsp;·&nbsp;
  <a href="https://devdox-nu.vercel.app">devdox-nu.vercel.app</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/apps/devdox-ai/installations/new">Install DevDox Free →</a>
</div>
