import { test } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { analyze, certify, Subject } from "../src/proof/analyze";
import { checkDecisions, supersededIds } from "../src/proof/check";
import { checkClaim } from "../src/proof/claims";
import { buildEvidence } from "../src/proof/evidence";
import { findDrops, findRemovedPatterns, guardsFromDrops, packageName } from "../src/proof/mine";
import { prove } from "../src/proof/prove";
import { markSuperseded, parseRecord, renderRecord } from "../src/proof/record";
import { runRule } from "../src/proof/rules";
import { memoryTree, tarballTree } from "../src/proof/tree";
import { Claim, Rule, RuleSchema } from "../src/proof/types";
import { parseDraft } from "../src/lib/llm";

const rule = (r: object): Rule => RuleSchema.parse(r);
const noMoment = rule({ kind: "forbid_import", module: "moment", scope: ["src/**"] });

const before = memoryTree({
  "src/a.ts": `import moment from "moment";\nmoment();`,
  "src/b.js": `const m = require("moment/locale/fr");`,
});
const after = memoryTree({ "src/a.ts": `import dayjs from "dayjs";`, "src/b.js": `const d = import("dayjs");` });

test("a rule is proven when it fails before and passes after", () => {
  const p = prove(noMoment, before, after);
  assert.equal(p.verdict, "proven");
  assert.equal(p.before, 2);
  assert.deepEqual(p.example, { file: "src/a.ts", line: 1, snippet: `import moment from "moment";` });
});

test("a rule that was already true is rejected", () => {
  assert.equal(prove(rule({ ...noMoment, module: "lodash" }), before, after).verdict, "rejected");
});

test("a rule that reads no files is rejected", () => {
  const p = prove(rule({ ...noMoment, scope: ["lib/**"] }), before, after);
  assert.match(p.reason, /no file it can read/);
});

test("a partial migration becomes a ratchet, but moving a violation does not", () => {
  const half = memoryTree({ "src/a.ts": "", "src/b.js": `require("moment")` });
  assert.equal(prove(noMoment, before, half).verdict, "ratchet");
  const moved = memoryTree({ "src/a.ts": "", "src/c.ts": `import "moment"` });
  assert.equal(prove(noMoment, before, moved).verdict, "rejected");
});

test("a renamed file keeps its allowance", () => {
  const base = memoryTree({ "src/a.ts": `import "moment"`, "src/b.ts": `import "moment"` });
  const head = memoryTree({ "src/z.ts": `import "moment"`, "src/b.ts": "" });
  assert.equal(prove(noMoment, base, head).verdict, "rejected");
  assert.equal(prove(noMoment, base, head, new Map([["src/z.ts", "src/a.ts"]])).verdict, "ratchet");
});

test("text in comments and strings is not an import or a call", () => {
  const t = memoryTree({ "src/a.ts": `// import moment from "moment"\nconst s = 'require("moment")';\n// eval("x")` });
  assert.equal(runRule(noMoment, t).length, 0);
  assert.equal(runRule(rule({ kind: "forbid_call", callee: "eval", scope: ["**"] }), t).length, 0);
});

test("similar module names do not match", () => {
  const t = memoryTree({ "src/a.ts": `import "moment-timezone"; import "./moment";` });
  assert.equal(runRule(noMoment, t).length, 0);
});

test("layer rules resolve relative paths, index files and .js endings", () => {
  const t = memoryTree({
    "src/ui/a.ts": `import "../db/client.js"`,
    "src/ui/b.tsx": `export * from "../db"`,
    "src/ui/c.ts": `import "../api/x"`,
    "src/db/client.ts": "",
    "src/db/index.ts": "",
    "src/api/x.ts": "",
  });
  const hits = runRule(rule({ kind: "forbid_layer", target: "src/db/**", scope: ["src/ui/**"] }), t);
  assert.deepEqual(hits.map((h) => h.file), ["src/ui/a.ts", "src/ui/b.tsx"]);
});

test("calls, required calls, dependencies and Python imports", () => {
  const t = memoryTree({
    "api/a.ts": `requireAuth(req); this.db!.query("x"); new Date()`,
    "api/b.ts": `export const x = 1`,
    "package.json": `{\n  "name": "moment",\n  "dependencies": {\n    "moment": "1"\n  }\n}`,
    "requirements.txt": "Requests==2.0\n",
    "app/m.py": "import os, requests.auth\nfrom requests import get\n# import requests",
  });
  assert.equal(runRule(rule({ kind: "forbid_call", callee: "this.db.query", scope: ["**"] }), t).length, 1);
  assert.deepEqual(runRule(rule({ kind: "require_call", callee: "requireAuth", scope: ["api/**"] }), t).map((v) => v.file), ["api/b.ts"]);
  assert.equal(runRule(rule({ kind: "forbid_dependency", package: "moment" }), t)[0].line, 4);
  assert.equal(runRule(rule({ kind: "forbid_dependency", package: "requests" }), t).length, 1);
  assert.equal(runRule(rule({ kind: "forbid_import", module: "requests", scope: ["**/*.py"] }), t).length, 2);
});

test("finds a dropped package by measuring, without an LLM", () => {
  const pkg = (d: object) => JSON.stringify({ dependencies: d });
  const base = memoryTree({ "package.json": pkg({ moment: "1", ky: "1" }), "a.ts": `import "moment"; import "ky"; import "./x"`, "b.ts": `import "ky"` });
  const head = memoryTree({ "package.json": pkg({ ky: "1" }), "a.ts": "", "b.ts": `import "ky"` });
  const drops = findDrops(base, head);
  assert.deepEqual(drops.map((d) => [d.module, d.before, d.after, d.removedDependency]), [["moment", 1, 0, true], ["ky", 2, 1, false]]);
  assert.equal(guardsFromDrops(drops).length, 1);
  assert.equal(packageName("@a/b/c", "x.ts"), "@a/b");
  assert.equal(packageName("@/lib", "x.ts"), "@/lib");
});

// ── Claims ────────────────────────────────────────────────────────
process.env.DEVDOX_SEND_DIFFS = "true";
const evidence = buildEvidence({
  title: "Replace moment with dayjs",
  body: "moment adds 70 kB to the bundle. We looked at Luxon but its API is too different.",
  commits: [],
  files: [{ filename: "src/a.ts", patch: `-import moment from "moment";\n+import dayjs from "dayjs";` }],
  slack: ["ana: customers on slow phones complained about load time"],
});
delete process.env.DEVDOX_SEND_DIFFS;

test("source code stays out of the LLM's evidence by default", () => {
  const e = buildEvidence({ title: "t", body: "", commits: [], files: [{ filename: "a.ts", patch: "+secret" }] });
  assert.deepEqual(e.map((x) => x.kind), ["title"]);
});

test("finds calls and layers a change removed", () => {
  const file = (body: string) => ({ "src/ui/a.ts": body, "src/ui/b.ts": body, "src/db/c.ts": "", "src/api/d.ts": "" });
  const found = findRemovedPatterns(memoryTree(file(`import "../db/c"; legacy.run()`)), memoryTree(file(`import "../api/d"`)));
  assert.deepEqual(found, ["src/ui/** imports src/db/**: in 2 files before, 0 after", "calls to legacy.run(): in 2 files before (src/**), 0 after"]);
  const gone = { module: "legacy", before: 1, after: 0, removedDependency: true, folders: [] };
  assert.equal(findRemovedPatterns(memoryTree(file(`legacy.run()`)), memoryTree(file("")), [gone]).length, 0);
});

const claim = (c: Partial<Claim>): Claim => ({ section: "problem", text: "", citations: [], ...c });
const cite = (evidence: string, quote: string) => [{ evidence, quote }];

test("a claim with a real quote is kept", () => {
  const c = checkClaim(claim({ text: "moment adds 70 kB to the bundle.", citations: cite("E2", "Moment adds 70 kB  to the bundle") }), evidence);
  assert.ok(c.ok, c.reason);
});

for (const [name, c, why] of [
  ["no citation", claim({ text: "moment is far too large" }), /cites no evidence/],
  ["invented quote", claim({ text: "moment is slow in the bundle", citations: cite("E2", "moment is slow to load") }), /does not appear/],
  ["unknown evidence", claim({ text: "moment adds to the bundle", citations: cite("E99", "moment adds 70 kB") }), /does not exist/],
  ["invented name", claim({ text: "moment adds load on Postgres in the bundle", citations: cite("E2", "moment adds 70 kB") }), /Postgres/],
  ["invented number", claim({ text: "moment adds 95 kB to the bundle", citations: cite("E2", "moment adds 70 kB") }), /95/],
  ["reason taken from code", claim({ text: "import moment from moment", citations: cite("E4", `import moment from "moment"`) }), /cites only code/],
  ["real quote, unrelated claim", claim({ text: "Support tickets from new contributors keep increasing", citations: cite("E2", "moment adds 70 kB") }), /backed/],
  ["no content", claim({ text: "Resolves #1736", citations: cite("E2", "moment adds 70 kB") }), /too short to say/],
  ["tiny quote", claim({ text: "moment adds to the bundle", citations: cite("E2", "moment") }), /too short/],
] as [string, Claim, RegExp][]) {
  test(`a claim is dropped: ${name}`, () => {
    const r = checkClaim(c, evidence);
    assert.equal(r.ok, false);
    assert.match(r.reason, why);
  });
}

// ── Records and checks ────────────────────────────────────────────
const subject: Subject = {
  title: "Replace moment with dayjs",
  source: "https://github.com/o/r/pull/42",
  base: { sha: "aaa", tree: before },
  head: { sha: "bbb", tree: after },
  evidence,
};
const draft = {
  claims: [
    claim({ section: "decision", text: "Replace moment with dayjs.", citations: cite("E1", "Replace moment with dayjs") }),
    claim({ text: "Customers on slow phones complained about load time.", citations: cite("E3", "slow phones complained") }),
    claim({ text: "Postgres was slow.", citations: cite("E2", "moment adds 70 kB") }),
  ],
  guards: [
    { statement: "Use dayjs, not moment.", rule: noMoment },
    { statement: "bad", rule: rule({ ...noMoment, module: "x" }) },
  ],
};
const record = renderRecord("D-42", certify(subject, draft));
const file = "docs/decisions/x-d-42.md";
const withRecord = (files: Record<string, string>, r = record) => memoryTree({ [file]: r, ...files });
const clean = { "src/a.ts": `import "dayjs"` };
const dirty = { "src/a.ts": `import "dayjs"`, "src/new.ts": `import "moment"` };

test("a record holds only what was verified and never shows private quotes", () => {
  assert.equal(parseRecord(record)!.guards.length, 1);
  assert.doesNotMatch(record, /Postgres/);
  assert.match(record, /quote checked, kept private/);
  assert.doesNotMatch(record, /“slow phones/);
});

test("a later change that breaks a decision is caught", () => {
  const r = checkDecisions({ trusted: withRecord(clean), base: withRecord(clean), head: withRecord(dirty) });
  assert.equal(r.ok, false);
  assert.equal(r.findings[0].violations[0].file, "src/new.ts");
});

test("a violation that was already there is not blamed on this change", () => {
  assert.ok(checkDecisions({ trusted: withRecord(dirty), base: withRecord(dirty), head: withRecord({ ...dirty, "src/z.ts": "" }) }).ok);
});

test("the new line is reported, not an old one above or below it", () => {
  const old = withRecord({ "src/a.ts": `import "moment/a"` });
  const head = withRecord({ "src/a.ts": `import "moment/b"\nimport "moment/a"` });
  assert.equal(checkDecisions({ trusted: old, base: old, head }).findings[0].violations[0].snippet, `import "moment/b"`);
});

test("without a base, the recorded state is the limit", () => {
  assert.equal(checkDecisions({ trusted: withRecord(dirty), head: withRecord(dirty) }).ok, false);
  assert.ok(checkDecisions({ trusted: withRecord(clean), head: withRecord(clean) }).ok);
});

test("deleting or weakening the record does not help", () => {
  const trusted = withRecord(clean);
  const deleted = checkDecisions({ trusted, base: trusted, head: memoryTree(dirty) });
  assert.equal(deleted.findings.length, 1);
  assert.equal(deleted.tampered.length, 1);
  const weak = checkDecisions({ trusted, base: trusted, head: withRecord(clean, record.replace('"module": "moment"', '"module": "zzz"')) });
  assert.equal(weak.tampered.length, 1);
});

test("a branch older than the record is not accused of deleting it", () => {
  assert.ok(checkDecisions({ trusted: withRecord(clean), base: memoryTree(clean), head: memoryTree(clean) }).ok);
});

test("a corrupted record fails loudly", () => {
  const bad = withRecord(clean, record.replace('"version": 1', '"version": 9'));
  assert.equal(checkDecisions({ trusted: bad, head: bad }).ok, false);
});

test("a decision can be replaced openly", () => {
  assert.deepEqual([...supersededIds("text\r\nSupersedes: D-42, d-7\r\n")], ["D-42", "D-7"]);
  assert.equal(supersededIds("I will not say supersedes D-42 here").size, 0);
  const trusted = withRecord(clean);
  const r = checkDecisions({ trusted, base: trusted, head: withRecord(dirty), description: "Supersedes: D-42" });
  assert.ok(r.ok);
  assert.equal(r.superseded[0].violations, 1);
  const old = withRecord(clean, markSuperseded(record, "D-50"));
  assert.equal(checkDecisions({ trusted: old, base: old, head: withRecord(dirty) }).checked, 0);
});

test("a failed rule is sent back once, and both rounds are kept", async () => {
  const seen: string[][] = [];
  const a = await analyze(subject, async (_e, failures) => {
    seen.push(failures);
    return failures.length
      ? { claims: [], guards: [{ statement: "fixed", rule: rule({ ...noMoment, scope: ["src/a.ts"] }) }] }
      : draft;
  });
  assert.equal(seen.length, 2);
  assert.equal(seen[1].length, 2, seen[1].join("; "));
  assert.equal(a.guards.filter((g) => g.proof.verdict === "proven").length, 2);
});

test("a call rule is dropped when the import is already forbidden", async () => {
  const src = { "src/a.ts": `import moment from "moment"; moment.utc()` };
  const a = await analyze({ ...subject, base: { sha: "a", tree: memoryTree(src) }, head: { sha: "b", tree: memoryTree({ "src/a.ts": "" }) } }, async () => ({
    claims: [],
    guards: [{ statement: "s", rule: noMoment }, { statement: "s", rule: rule({ kind: "forbid_call", callee: "moment.utc", scope: ["src/**"] }) }],
  }));
  assert.deepEqual(a.guards.map((g) => g.draft.rule.kind), ["forbid_import"]);
});

test("malformed draft items are dropped without losing the rest", () => {
  const d = parseDraft('Sure! {"claims":[{"section":"nope"},{"section":"risk","text":"t"}],"guards":[{"statement":"s","rule":{"kind":"run_script"}}]}');
  assert.equal(d.claims.length, 1);
  assert.equal(d.guards.length, 0);
});

test("reads a GitHub style tarball, including long paths", () => {
  const entry = (name: string, body: string, type = "0") => {
    const h = Buffer.alloc(512);
    h.write(name.slice(0, 100), 0);
    h.write(Buffer.byteLength(body).toString(8).padStart(11, "0"), 124);
    h.write(type, 156);
    return Buffer.concat([h, Buffer.from(body), Buffer.alloc((512 - (Buffer.byteLength(body) % 512)) % 512)]);
  };
  const long = `repo/${"d".repeat(120)}/é.ts`;
  const rest = ` path=${long}\n`;
  let len = Buffer.byteLength(rest) + 3;
  const tar = Buffer.concat([
    entry("pax_global_header", "52 comment=x\n", "g"),
    entry("repo/", "", "5"),
    entry("repo/src/a.ts", "hello"),
    entry("x", `${len}${rest}`, "x"),
    entry("cut", "deep"),
    Buffer.alloc(1024),
  ]);
  const t = tarballTree(gzipSync(tar));
  assert.deepEqual(t.paths, [long.slice(5), "src/a.ts"].sort());
  assert.equal(t.read(long.slice(5))!.text, "deep");
});
