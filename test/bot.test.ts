// Drives the bot against a GitHub that lives in memory. Only the network is replaced.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import axios from "axios";
import { recordMerged, reviewPullRequest } from "../src/bot/handler";
import { fetchPullRequest } from "../src/lib/github";
import { parseRecord } from "../src/proof/record";

for (const k of ["REDIS_URL", "REDIS_TOKEN", "JIRA_BASE_URL", "LINEAR_API_KEY", "SLACK_BOT_TOKEN"]) delete process.env[k];
mock.method(console, "warn", () => {});
mock.method(console, "log", () => {});
mock.method(console, "error", () => {});

type Files = Record<string, string>;

function tarball(files: Files): Buffer {
  const parts = Object.entries(files).map(([name, body]) => {
    const h = Buffer.alloc(512);
    const size = Buffer.byteLength(body);
    h.write(`repo/${name}`, 0);
    h.write(size.toString(8).padStart(11, "0"), 124);
    h.write("0", 156);
    return Buffer.concat([h, Buffer.from(body), Buffer.alloc((512 - (size % 512)) % 512)]);
  });
  return gzipSync(Buffer.concat([...parts, Buffer.alloc(1024)]));
}

function fakeGitHub(refs: Record<string, Files>, pr: any) {
  const comments: any[] = [];
  const statuses: any[] = [];
  const changed = Object.keys({ ...refs.base, ...refs.head }).filter((f) => refs.base[f] !== refs.head[f]);
  const notFound = () => Object.assign(new Error("Not Found"), { status: 404 });
  const octokit = {
    paginate: async (fn: any, args: any) => (await fn(args)).data,
    pulls: {
      get: async () => ({ data: { html_url: "https://github.com/o/r/pull/42", base: { sha: "base", ref: "main" }, head: { sha: "head" }, ...pr } }),
      listCommits: async () => ({ data: [{ sha: "c0ffee0000", commit: { message: pr.title } }] }),
      listFiles: async () => ({ data: changed.map((filename) => ({ filename, status: !(filename in refs.base) ? "added" : !(filename in refs.head) ? "removed" : "modified", changes: 60 })) }),
    },
    repos: {
      compareCommitsWithBasehead: async () => ({ data: { merge_base_commit: { sha: "base" } } }),
      downloadTarballArchive: async ({ ref }: any) => ({ data: tarball(refs[ref]) }),
      createCommitStatus: async (s: any) => void statuses.push(s),
      getContent: async ({ path, ref, mediaType }: any) => {
        const inside = Object.keys(refs[ref]).filter((f) => f.startsWith(`${path}/`));
        if (inside.length) return { data: inside.map((f) => ({ type: "file", name: f.split("/").pop(), path: f })) };
        if (!(path in refs[ref])) throw notFound();
        if (mediaType) return { data: refs[ref][path] };
        return { data: { sha: "blob", content: Buffer.from(refs[ref][path]).toString("base64") } };
      },
      createOrUpdateFileContents: async ({ path, branch, content }: any) => {
        refs[branch][path] = Buffer.from(content, "base64").toString("utf8");
      },
    },
    issues: {
      listComments: async () => ({ data: comments }),
      createComment: async ({ body }: any) => void comments.push({ id: comments.length + 1, user: { type: "Bot" }, body }),
      updateComment: async ({ comment_id, body }: any) => void (comments.find((c) => c.id === comment_id).body = body),
    },
  };
  return { octokit, comments, statuses, refs };
}

const reply = (draft: object) => ({ data: { choices: [{ message: { content: JSON.stringify(draft) } }] } });
const old = { "package.json": `{"dependencies":{"moment":"1"}}`, "src/a.ts": `import "moment"`, "src/b.ts": `import "moment"` };
const fresh = { "package.json": `{"dependencies":{"dayjs":"1"}}`, "src/a.ts": `import "dayjs"`, "src/b.ts": `import "dayjs"` };
const pr42 = { title: "Replace moment with dayjs", body: "moment is too large for our bundle.", merged: false };

async function mergedRepo() {
  mock.method(axios, "post", async () =>
    reply({
      claims: [
        { section: "problem", text: "moment is too large for our bundle.", citations: [{ evidence: "E2", quote: "too large for our bundle" }] },
        { section: "consequence", text: "Kafka latency falls by 40%.", citations: [{ evidence: "E2", quote: "too large for our bundle" }] },
      ],
      guards: [],
    })
  );
  const gh = fakeGitHub({ base: { ...old }, head: { ...fresh }, main: { ...fresh } }, { ...pr42, merged: true, merged_at: "2026-01-02T03:04:05Z" });
  await recordMerged(gh.octokit, "o", "r", 42);
  return gh;
}

test("an open PR gets one comment and no saved record", async () => {
  mock.method(axios, "post", async () => reply({ claims: [], guards: [] }));
  const gh = fakeGitHub({ base: { ...old }, head: { ...fresh }, main: { ...old } }, pr42);
  await reviewPullRequest(gh.octokit, "o", "r", 42, "fresh");
  await reviewPullRequest(gh.octokit, "o", "r", 42, "fresh");
  assert.equal(gh.comments.length, 1);
  assert.match(gh.comments[0].body, /\*\*Proven:\*\* moment was removed/);
  assert.equal(gh.statuses[0].state, "success");
  assert.ok(!Object.keys(gh.refs.main).some((f) => f.startsWith("docs/")));
});

test("a merged PR saves its record, without what the AI made up", async () => {
  const gh = await mergedRepo();
  const [path] = Object.keys(gh.refs.main).filter((f) => f.startsWith("docs/"));
  assert.equal(path, "docs/decisions/2026-01-02-replace-moment-with-dayjs-d-42.md");
  const record = gh.refs.main[path];
  assert.equal(parseRecord(record)!.guards[0].verdict, "proven");
  assert.match(record, /too large for our bundle/);
  assert.doesNotMatch(record, /Kafka/);
  assert.match(gh.comments[0].body, /1 AI statement dropped/);
});

test("a later PR that breaks it fails, even when the LLM is down", async () => {
  const { refs } = await mergedRepo();
  mock.method(axios, "post", async () => {
    throw Object.assign(new Error("down"), { response: { status: 401 } });
  });
  const main = refs.main;
  const head = { ...main, "src/new.ts": `\nimport "moment/locale/fr"` };
  const gh = fakeGitHub({ base: { ...main }, head, main }, { title: "Add French dates", body: "", merged: false });
  await reviewPullRequest(gh.octokit, "o", "r", 42, "fresh");
  assert.equal(gh.statuses[0].state, "failure");
  assert.match(gh.comments[0].body, /This breaks \[D-42/);
  assert.match(gh.comments[0].body, /src\/new\.ts#L2/);

  const open = fakeGitHub(gh.refs, { title: "Add French dates", body: "Supersedes: D-42", merged: false });
  await reviewPullRequest(open.octokit, "o", "r", 42, "fresh");
  assert.equal(open.statuses[0].state, "success");
});

test("opting out of records does not opt out of the check", async () => {
  const { refs } = await mergedRepo();
  const head = { ...refs.main, "src/new.ts": `import "moment"` };
  const gh = fakeGitHub({ base: { ...refs.main }, head, main: refs.main }, { title: "x", body: "[skip-docs]", merged: false });
  await reviewPullRequest(gh.octokit, "o", "r", 7, "fresh");
  assert.equal(gh.statuses[0].state, "failure");
});

test("merging a replacement retires the old decision", async () => {
  const { refs } = await mergedRepo();
  const head = { ...refs.main, "src/new.ts": `import "moment"` };
  const gh = fakeGitHub({ base: { ...refs.main }, head, main: { ...head } }, { title: "Go back to moment", body: "Supersedes: D-42\n[skip-docs]", merged: true });
  await recordMerged(gh.octokit, "o", "r", 50);
  const record = Object.entries(gh.refs.main).find(([f]) => f.endsWith("d-42.md"))![1];
  assert.equal(parseRecord(record)!.status, "superseded");
  assert.equal(parseRecord(record)!.supersededBy, "D-50");
});

test("a record that can't be saved is reported, not lost in a log", async () => {
  const gh = fakeGitHub({ base: { ...old }, head: { ...fresh }, main: { ...fresh } }, { ...pr42, merged: true });
  gh.octokit.repos.createOrUpdateFileContents = async () => {
    throw new Error("protected branch");
  };
  await recordMerged(gh.octokit, "o", "r", 42);
  assert.match(gh.comments[0].body, /could not be saved/);
});

test("the code before a PR is rebuilt from the code after it", async () => {
  const base = { "src/a.ts": "1", "src/gone.ts": "2", "src/old.ts": "3", "src/same.ts": "4" };
  const head = { "src/a.ts": "one", "src/new.ts": "3", "src/same.ts": "4", "src/added.ts": "5" };
  const gh = fakeGitHub({ base, head, main: {} }, pr42);
  gh.octokit.pulls.listFiles = async () => ({
    data: [
      { filename: "src/a.ts", status: "modified", changes: 1 },
      { filename: "src/gone.ts", status: "removed", changes: 1 },
      { filename: "src/new.ts", previous_filename: "src/old.ts", status: "renamed", changes: 0 },
      { filename: "src/added.ts", status: "added", changes: 1 },
    ],
  });
  const { base: rebuilt } = await fetchPullRequest(gh.octokit, "o", "r", 42);
  assert.deepEqual(Object.fromEntries(rebuilt.tree.paths.map((p) => [p, rebuilt.tree.read(p)!.text])), base);
});
