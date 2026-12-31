// src/proof/types.ts
import { z } from "zod";

const Glob = z.string().min(1).max(200);
const Scope = {
  scope: z.array(Glob).min(1).max(10),
  except: z.array(Glob).max(20).default([]),
};

/**
 * A rule is data, never code. DevDox runs rules drafted by an LLM from text
 * that strangers can write (PR descriptions), so there is nothing here that
 * can execute: no scripts and no regular expressions.
 */
export const RuleSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("forbid_import"), module: z.string().min(1).max(200), ...Scope }),
  z.object({ kind: z.literal("forbid_layer"), target: Glob, ...Scope }),
  z.object({ kind: z.literal("forbid_call"), callee: z.string().min(1).max(200), ...Scope }),
  z.object({ kind: z.literal("require_call"), callee: z.string().min(1).max(200), ...Scope }),
  z.object({ kind: z.literal("forbid_text"), text: z.string().min(4).max(300), ...Scope }),
  z.object({
    kind: z.literal("forbid_dependency"),
    package: z.string().min(1).max(200),
    scope: z.array(Glob).min(1).max(10).default(["**/package.json", "**/requirements*.txt"]),
    except: z.array(Glob).max(20).default([]),
  }),
]);
export type Rule = z.infer<typeof RuleSchema>;

export const SECTIONS = ["problem", "decision", "alternative", "consequence", "risk"] as const;
export type Section = (typeof SECTIONS)[number];

export const ClaimSchema = z.object({
  section: z.enum(SECTIONS),
  text: z.string().min(1).max(600),
  citations: z.array(z.object({ evidence: z.string(), quote: z.string() })).max(5).default([]),
});
export type Claim = z.infer<typeof ClaimSchema>;

export const GuardDraftSchema = z.object({
  statement: z.string().min(1).max(300),
  rule: RuleSchema,
});
export type GuardDraft = z.infer<typeof GuardDraftSchema>;

export interface Draft {
  claims: Claim[];
  guards: GuardDraft[];
}

export type EvidenceKind = "title" | "description" | "commit" | "diff" | "jira" | "linear" | "slack";
export interface Evidence {
  id: string;
  kind: EvidenceKind;
  label: string;
  text: string;
}

export interface Violation {
  file: string;
  line: number;
  snippet: string;
}

/**
 * proven    fails on the code before the PR, passes on the code after it
 * ratchet   fails on both, but the PR removed violations and added none
 * rejected  anything else: the PR does not demonstrate this rule
 */
export type Verdict = "proven" | "ratchet" | "rejected";

export interface Proof {
  verdict: Verdict;
  reason: string;
  before: number;
  after: number;
  /** One place the old code broke the rule: the receipt. */
  example?: Violation;
  /** Violations left at the head commit, by file. */
  remaining: Record<string, number>;
}

export const GuardSchema = z.object({
  id: z.string(),
  statement: z.string(),
  rule: RuleSchema,
  verdict: z.enum(["proven", "ratchet"]),
  before: z.number(),
  after: z.number(),
  remaining: z.record(z.string(), z.number()).default({}),
});
export type Guard = z.infer<typeof GuardSchema>;

export const DecisionSchema = z.object({
  version: z.literal(1),
  id: z.string().regex(/^D-[A-Za-z0-9]+$/),
  title: z.string(),
  status: z.enum(["accepted", "superseded"]),
  supersededBy: z.string().optional(),
  source: z.string(),
  base: z.string(),
  head: z.string(),
  guards: z.array(GuardSchema),
});
export type Decision = z.infer<typeof DecisionSchema>;
