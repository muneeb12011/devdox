// src/lib/github.ts
import { Renames } from "../proof/prove";
import { DECISIONS_DIR } from "../proof/rules";
import { memoryTree, overlayTree, tarballTree, Tree } from "../proof/tree";

export interface PullRequestData {
  owner: string;
  repo: string;
  number: number;
  pr: any;
  commits: any[];
  files: any[];
  /** Where the PR branched off, the PR's own code, and the decisions of the branch it goes into. */
  base: { sha: string; tree: Tree };
  head: { sha: string; tree: Tree };
  trusted: Tree;
  renames: Renames;
}

export function parsePullUrl(url: string) {
  const m = url.match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/);
  if (!m) throw new Error(`Invalid PR URL: ${url}`);
  return { owner: m[1], repo: m[2], number: Number(m[3]) };
}

export async function createOctokit(token?: string) {
  const { Octokit } = await import("@octokit/rest");
  return new Octokit({ auth: token || process.env.GITHUB_TOKEN || undefined });
}

export async function fetchTree(octokit: any, owner: string, repo: string, ref: string): Promise<Tree> {
  const res = await octokit.repos.downloadTarballArchive({ owner, repo, ref });
  return tarballTree(Buffer.from(res.data as ArrayBuffer));
}

/** Above this many changed files, a second archive is faster than one request per file. */
const MAX_SINGLE_FILES = 80;
const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|svg|pdf|woff2?|ttf|eot|mp[34]|zip|gz|wasm)$/i;

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    })
  );
  return out;
}

async function fetchFile(octokit: any, owner: string, repo: string, ref: string, path: string): Promise<string> {
  const { data } = await octokit.repos.getContent({ owner, repo, ref, path, mediaType: { format: "raw" } });
  return typeof data === "string" ? data : JSON.stringify(data);
}

/** Rebuilds the code before the PR from the code after it, which saves a large download. */
async function fetchBaseTree(octokit: any, owner: string, repo: string, sha: string, head: Tree, files: any[]): Promise<Tree> {
  const old = files.filter((f) => f.status !== "added" && !BINARY.test(f.filename));
  if (old.length > MAX_SINGLE_FILES) return fetchTree(octokit, owner, repo, sha);
  const changes = new Map<string, string | null>(files.map((f) => [f.filename, null]));
  const texts = await mapLimit(old, 8, (f) => fetchFile(octokit, owner, repo, sha, f.previous_filename ?? f.filename));
  old.forEach((f, i) => changes.set(f.previous_filename ?? f.filename, texts[i]));
  return overlayTree(head, changes);
}

/** Only the decision records of a branch, which is all that is trusted from it. */
export async function fetchDecisionTree(octokit: any, owner: string, repo: string, ref: string): Promise<Tree> {
  let entries: any[];
  try {
    const { data } = await octokit.repos.getContent({ owner, repo, ref, path: DECISIONS_DIR });
    entries = Array.isArray(data) ? data : [];
  } catch (err: any) {
    if (err.status === 404) return memoryTree({});
    throw err;
  }
  const paths = entries.filter((e) => e.type === "file" && e.name.endsWith(".md")).map((e) => e.path);
  const texts = await mapLimit(paths, 8, (path) => fetchFile(octokit, owner, repo, ref, path));
  return memoryTree(Object.fromEntries(paths.map((path, i) => [path, texts[i]])));
}

export async function fetchPullRequest(octokit: any, owner: string, repo: string, number: number): Promise<PullRequestData> {
  const target = { owner, repo, pull_number: number };
  const [{ data: pr }, commits, files] = await Promise.all([
    octokit.pulls.get(target),
    octokit.paginate(octokit.pulls.listCommits, { ...target, per_page: 100 }),
    octokit.paginate(octokit.pulls.listFiles, { ...target, per_page: 100 }),
  ]);
  const { data: comparison } = await octokit.repos.compareCommitsWithBasehead({
    owner,
    repo,
    basehead: `${pr.base.sha}...${pr.head.sha}`,
    per_page: 1,
  });
  const baseSha: string = comparison.merge_base_commit.sha;

  const [head, trusted] = await Promise.all([
    fetchTree(octokit, owner, repo, pr.head.sha),
    // The branch may have gained decisions since this PR branched off.
    fetchDecisionTree(octokit, owner, repo, pr.base.ref),
  ]);
  const base = await fetchBaseTree(octokit, owner, repo, baseSha, head, files);
  const renames: Renames = new Map(
    files.filter((f: any) => f.previous_filename).map((f: any) => [f.filename, f.previous_filename])
  );
  return {
    owner, repo, number, pr, commits, files, renames, trusted,
    base: { sha: baseSha, tree: base },
    head: { sha: pr.head.sha, tree: head },
  };
}
