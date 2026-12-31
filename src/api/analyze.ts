import { Request, Response } from "express";
import { createOctokit, fetchPullRequest, parsePullUrl } from "../lib/github";
import { renderRecord } from "../proof/record";
import { analyzePR } from "../services/analyzePR";

export default async function handler(req: Request, res: Response) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  let target: ReturnType<typeof parsePullUrl>;
  try {
    target = parsePullUrl(String(req.body?.prUrl));
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
  try {
    const data = await fetchPullRequest(await createOctokit(), target.owner, target.repo, target.number);
    const analysis = await analyzePR(data, "fresh");
    return res.status(200).json({ record: analysis && renderRecord(`D-${target.number}`, analysis) });
  } catch (err: any) {
    console.error("[API] Analysis failed:", err.message);
    return res.status(500).json({ error: "Analysis failed", message: err.message });
  }
}
