// src/proof/tree.ts
// A snapshot of a repository at one point in time, from git, disk or GitHub.
import { spawnSync } from "child_process";
import { createHash } from "crypto";
import { existsSync, readFileSync, statSync } from "fs";
import { join } from "path";
import { gunzipSync } from "zlib";

const MAX_FILE_BYTES = 512 * 1024;
const IGNORED = /(^|\/)(node_modules|dist|build|vendor|\.next|coverage)\/|\.min\.js$|(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/;

export interface Tree {
  paths: string[];
  has(path: string): boolean;
  /** Load many files at once, so that git is not started once per file. */
  load(paths: string[]): void;
  /** Content plus a key that identifies it, or null when it can't be read as text. */
  read(path: string): { key: string; text: string } | null;
}

export function git(cwd: string, args: string[], input?: string): Buffer {
  const res = spawnSync("git", args, { cwd, input, maxBuffer: 1024 * 1024 * 1024, windowsHide: true });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`git ${args[0]} failed: ${res.stderr.toString().trim()}`);
  }
  return res.stdout;
}

/** Resolve a ref to a commit id. Refuses anything git could read as an option. */
export function resolveCommit(cwd: string, ref: string): string {
  if (ref.startsWith("-")) throw new Error(`Invalid ref: ${ref}`);
  return git(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).toString().trim();
}

const asText = (buf: Buffer): string | null =>
  buf.length > MAX_FILE_BYTES || buf.includes(0) ? null : buf.toString("utf8");

const keyOf = (buf: Buffer) => createHash("sha1").update(buf).digest("hex");

export function memoryTree(files: Record<string, string>): Tree {
  const map = new Map(Object.entries(files).filter(([p]) => !IGNORED.test(p)));
  return {
    paths: [...map.keys()].sort(),
    has: (p) => map.has(p),
    load: () => {},
    read: (p) => (map.has(p) ? { key: keyOf(Buffer.from(map.get(p)!)), text: map.get(p)! } : null),
  };
}

/** Blobs are immutable, so their text can be shared by every tree of a run. */
const blobText = new Map<string, string | null>();

export function gitTree(cwd: string, commit: string): Tree {
  return blobTree(cwd, listBlobs(cwd, commit));
}

/** Path to blob id, for every text candidate in a commit. */
export function listBlobs(cwd: string, commit: string): Map<string, string> {
  const blobs = new Map<string, string>();
  for (const row of git(cwd, ["ls-tree", "-r", "-z", commit]).toString("utf8").split("\0")) {
    const m = row.match(/^(\d+) blob ([0-9a-f]+)\t([\s\S]+)$/);
    if (m && m[1] !== "120000" && !IGNORED.test(m[3])) blobs.set(m[3], m[2]);
  }
  return blobs;
}

/** `paths` can be narrowed while `has` still answers for the whole commit. */
export function blobTree(cwd: string, blobs: Map<string, string>, paths = [...blobs.keys()]): Tree {
  const load = (paths: string[]) => {
    const need = [...new Set(paths.map((p) => blobs.get(p)))].filter(
      (id): id is string => !!id && !blobText.has(id)
    );
    if (!need.length) return;
    const out = git(cwd, ["cat-file", "--batch"], need.join("\n") + "\n");
    let at = 0;
    for (const id of need) {
      const eol = out.indexOf(10, at);
      const size = Number(out.subarray(at, eol).toString().split(" ")[2]);
      if (!Number.isInteger(size)) throw new Error(`git could not read blob ${id}`);
      blobText.set(id, asText(out.subarray(eol + 1, eol + 1 + size)));
      at = eol + 1 + size + 1;
    }
  };

  return {
    paths: [...paths].sort(),
    has: (p) => blobs.has(p),
    load,
    read(p) {
      const id = blobs.get(p);
      if (!id) return null;
      load([p]);
      const text = blobText.get(id);
      return text == null ? null : { key: id, text };
    },
  };
}

export const isIgnored = (path: string) => IGNORED.test(path);

/** Another tree with some files replaced, or removed when the new text is null. */
export function overlayTree(under: Tree, changes: Map<string, string | null>): Tree {
  const changed = memoryTree(Object.fromEntries([...changes].filter((c): c is [string, string] => c[1] !== null)));
  const has = (p: string) => (changes.has(p) ? changed.has(p) : under.has(p));
  return {
    paths: [...new Set([...under.paths, ...changed.paths])].filter(has).sort(),
    has,
    load: (paths) => under.load(paths.filter((p) => !changes.has(p))),
    read: (p) => (changes.has(p) ? changed.read(p) : under.read(p)),
  };
}

/** The files on disk right now, including changes that are not committed yet. */
export function workingTree(cwd: string): Tree {
  const paths = git(cwd, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"])
    .toString("utf8")
    .split("\0")
    .filter((p) => p && !IGNORED.test(p) && existsSync(join(cwd, p)) && statSync(join(cwd, p)).isFile());
  const set = new Set(paths);
  return {
    paths: [...set].sort(),
    has: (p) => set.has(p),
    load: () => {},
    read(p) {
      if (!set.has(p)) return null;
      const buf = readFileSync(join(cwd, p));
      const text = asText(buf);
      return text == null ? null : { key: keyOf(buf), text };
    },
  };
}

/** Read a GitHub tarball. Two downloads replace one API call per file. */
export function tarballTree(archive: Buffer): Tree {
  const tar = gunzipSync(archive, { maxOutputLength: 400 * 1024 * 1024 });
  const files = new Map<string, Buffer>();
  const field = (h: Buffer, from: number, len: number) => {
    const raw = h.subarray(from, from + len);
    const end = raw.indexOf(0);
    return raw.subarray(0, end === -1 ? len : end).toString("utf8");
  };

  let longName: string | undefined;
  for (let at = 0; at + 512 <= tar.length; ) {
    const header = tar.subarray(at, at + 512);
    if (header[0] === 0) break;
    const size = parseInt(field(header, 124, 12).trim() || "0", 8);
    if (!Number.isInteger(size)) throw new Error("Malformed repository archive");
    const type = String.fromCharCode(header[156]);
    const body = tar.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;

    if (type === "g") continue;
    if (type === "x") {
      longName = paxPath(body) ?? longName;
      continue;
    }
    const prefix = field(header, 345, 155);
    const name = longName ?? (prefix ? `${prefix}/` : "") + field(header, 0, 100);
    longName = undefined;
    // GitHub puts everything under one "owner-repo-sha/" folder.
    const path = name.slice(name.indexOf("/") + 1);
    if ((type === "0" || type === "\0") && path && !IGNORED.test(path)) files.set(path, body);
  }

  return {
    paths: [...files.keys()].sort(),
    has: (p) => files.has(p),
    load: () => {},
    read(p) {
      const buf = files.get(p);
      const text = buf && asText(buf);
      return buf && text != null ? { key: keyOf(buf), text } : null;
    },
  };
}

function paxPath(body: Buffer): string | undefined {
  // Records are "<length> <key>=<value>\n", and the length counts bytes.
  for (let at = 0; at < body.length; ) {
    const space = body.indexOf(32, at);
    const len = Number(body.subarray(at, space).toString());
    if (space === -1 || !len) return undefined;
    const record = body.subarray(space + 1, at + len - 1).toString("utf8");
    if (record.startsWith("path=")) return record.slice(5);
    at += len;
  }
  return undefined;
}
