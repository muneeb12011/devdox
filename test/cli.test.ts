import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { countOverHistory } from "../src/proof/history";
import { runRule } from "../src/proof/rules";
import { gitTree } from "../src/proof/tree";
import { RuleSchema } from "../src/proof/types";

const cli = join(__dirname, "../src/cli/index.ts");
let repo: string;

const git = (...args: string[]) => {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], { cwd: repo, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const devdox = (...args: string[]) => {
  const r = spawnSync(process.execPath, ["--import", "tsx", cli, "--repo", repo, ...args], { encoding: "utf8", cwd: join(__dirname, "..") });
  return { code: r.status, out: r.stdout + r.stderr };
};
const write = (path: string, text: string) => {
  mkdirSync(join(repo, path, ".."), { recursive: true });
  writeFileSync(join(repo, path), text);
};
const commit = (message: string) => {
  git("add", "-A");
  git("commit", "-q", "-m", message);
  return git("rev-parse", "HEAD");
};

before(() => {
  repo = mkdtempSync(join(tmpdir(), "devdox-"));
  git("init", "-q", "-b", "main");
});
after(() => rmSync(repo, { recursive: true, force: true }));

test("record, check, replace and history work on a real git repository", () => {
  write("src/a.ts", `import moment from "moment";\n`);
  write("src/ü b.ts", `import moment from "moment";\n`);
  const base = commit("start");
  write("src/a.ts", `import dayjs from "dayjs";\n`);
  write("src/ü b.ts", "export {};\n");
  const head = commit("Replace moment with dayjs\n\nmoment made the bundle too large.");

  const rule = JSON.stringify({ kind: "forbid_import", module: "moment", scope: ["src/**"] });
  assert.match(devdox("prove", base, head, rule).out, /PROVEN/);
  assert.equal(devdox("prove", head, head, rule).code, 1);

  write("draft.json", JSON.stringify({
    claims: [
      { section: "problem", text: "moment made the bundle too large.", citations: [{ evidence: "E2", quote: "moment made the bundle too large" }] },
      { section: "problem", text: "moment slowed down Postgres.", citations: [{ evidence: "E2", quote: "moment made the bundle too large" }] },
    ],
    guards: [{ statement: "Use dayjs, not moment.", rule: JSON.parse(rule) }],
  }));
  const saved = devdox("record", base, head, "--draft", join(repo, "draft.json"), "--save");
  assert.equal(saved.code, 0, saved.out);
  assert.match(saved.out, /dropped: moment slowed down Postgres/);
  rmSync(join(repo, "draft.json"));
  const [file] = readdirSync(join(repo, "docs/decisions"));
  const id = `D-${head.slice(0, 7)}`;
  assert.match(file, new RegExp(id.toLowerCase()));
  commit("record");
  assert.equal(devdox("check").code, 0);

  git("switch", "-q", "-c", "feature");
  write("src/new.ts", `import "moment";\n`);
  const broken = devdox("check", "--base", "main");
  assert.equal(broken.code, 1, broken.out);
  assert.match(broken.out, /src\/new\.ts:1/);

  commit(`Bring moment back\n\nSupersedes: ${id}`);
  assert.equal(devdox("check", "--base", "main").code, 0);

  const history = devdox("history");
  assert.match(history.out, /broken by .*Bring moment back/);
  assert.equal(devdox("check", "--base", "--output=x").code, 2);

  // The fast walk must agree with running every rule on every commit from scratch.
  git("mv", "src/new.ts", "src/moved.ts");
  commit("move");
  write("src/ui/x.ts", `import "../db/y";\n`);
  commit("import a file that does not exist yet");
  write("src/db/y.ts", "export {};\n");
  commit("now it exists");
  rmSync(join(repo, "src/moved.ts"));
  commit("delete");
  const commits = git("log", "--first-parent", "--reverse", "--format=%H").split("\n");
  const rules = [
    RuleSchema.parse(JSON.parse(rule)),
    RuleSchema.parse({ kind: "forbid_layer", target: "src/db/**", scope: ["src/ui/**"] }),
  ];
  const slow = rules.map((r) => commits.map((c) => runRule(r, gitTree(repo, c)).length));
  assert.deepEqual(countOverHistory(repo, commits, rules), slow);
  assert.deepEqual(slow[1].slice(-3), [0, 1, 1]);
});
