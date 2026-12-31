// src/proof/history.ts
// Counts violations in every commit. Only files a commit touched are read again,
// so thousands of commits take seconds instead of hours.
import { countByFile } from "./prove";
import { filesInScope, runRule } from "./rules";
import { blobTree, git, isIgnored, listBlobs } from "./tree";
import { Rule } from "./types";

type Change = [path: string, blob: string | null];

/** `commits` go from old to new along the first parent. Returns one row of counts per rule. */
export function countOverHistory(repo: string, commits: string[], rules: Rule[]): number[][] {
  if (!commits.length || !rules.length) return rules.map(() => []);
  const blobs = listBlobs(repo, commits[0]);
  const perFile = rules.map((r) => countByFile(runRule(r, blobTree(repo, blobs))));
  const total = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0);
  const rows = perFile.map((c) => [total(c)]);
  const changes = readChanges(repo, commits);

  // Fetch every version of the relevant files in a few large reads.
  const BATCH = 300;
  for (let i = 1; i < commits.length; i++) {
    if (i % BATCH === 1) {
      const versions = new Map<string, string>();
      for (const c of commits.slice(i, i + BATCH)) {
        for (const [path, blob] of changes.get(c) ?? []) if (blob) versions.set(`${blob}/${path}`, blob);
      }
      const byPath = new Map([...versions].map(([key, blob]) => [key.slice(key.indexOf("/") + 1), blob]));
      const wanted = new Set(rules.flatMap((r) => filesInScope(r, blobTree(repo, byPath))));
      const all = new Map([...versions].filter(([key]) => wanted.has(key.slice(key.indexOf("/") + 1))));
      blobTree(repo, all).load([...all.keys()]);
    }

    const touched = changes.get(commits[i]) ?? [];
    let filesMoved = false;
    for (const [path, blob] of touched) {
      if (blob === null || !blobs.has(path)) filesMoved = true;
      if (blob === null) blobs.delete(path);
      else blobs.set(path, blob);
    }
    const now = blobTree(repo, blobs, touched.filter(([, blob]) => blob).map(([path]) => path));
    rules.forEach((rule, r) => {
      if (rule.kind === "forbid_layer" && filesMoved) {
        // Whether an import resolves can depend on a file this commit added.
        perFile[r] = countByFile(runRule(rule, blobTree(repo, blobs)));
      } else {
        for (const [path] of touched) delete perFile[r][path];
        Object.assign(perFile[r], countByFile(runRule(rule, now)));
      }
      rows[r].push(total(perFile[r]));
    });
  }
  return rows;
}

function readChanges(repo: string, commits: string[]): Map<string, Change[]> {
  const out = new Map<string, Change[]>();
  if (commits.length < 2) return out;
  const raw = git(repo, [
    "log", "--first-parent", "-m", "--raw", "--no-renames", "--no-abbrev", "-z", "--format=%x01%H",
    `${commits[0]}..${commits[commits.length - 1]}`,
  ]).toString("utf8");
  for (const entry of raw.split("\x01").slice(1)) {
    const parts = entry.split("\0");
    const list: Change[] = [];
    // A record is ":oldmode newmode oldblob newblob status", then its path.
    for (let i = 1; i < parts.length - 1; i++) {
      const m = parts[i].match(/^\n?:\d+ (\d+) [0-9a-f]+ ([0-9a-f]+) [A-Z]/);
      if (!m) continue;
      const path = parts[++i];
      if (isIgnored(path)) continue;
      const isFile = m[1] === "100644" || m[1] === "100755";
      list.push([path, isFile ? m[2] : null]);
    }
    out.set(parts[0].trim(), list);
  }
  return out;
}
