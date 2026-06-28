// smithers-source: custom
// smithers-metadata-version: 1
// smithers-display-name: Go Review Fix
// smithers-description: Harsh Go code review with devenv-guided surgical fix loop — one issue per iteration.
// smithers-tags: go, review, quality, devenv, fix
/** @jsxImportSource smithers-orchestrator */
import { createSmithers } from "smithers-orchestrator";
import { z } from "zod/v4";
import { execSync } from "node:child_process";
import { agents } from "../agents";
import GoReviewPrompt from "../prompts/go-review.mdx";
import GoFixPrompt from "../prompts/go-fix.mdx";

const reviewIssueSchema = z.looseObject({
  id: z.string(),
  severity: z.enum(["critical", "major", "minor", "nit"]),
  category: z.enum(["structure", "naming", "errors", "interfaces", "tests", "security", "comments", "performance", "correctness"]),
  file: z.string(),
  lineHint: z.string().default(""),
  description: z.string(),
  remediation: z.string().default(""),
});

const reviewOutputSchema = z.looseObject({
  overallGrade: z.string().default(""),
  summary: z.string().default(""),
  issues: z.array(reviewIssueSchema).default([]),
});

const fixOutputSchema = z.looseObject({
  issueId: z.string().default(""),
  summary: z.string().default(""),
  filesChanged: z.array(z.string()).default([]),
  followUpIssues: z.array(z.string()).default([]),
});

const validateOutputSchema = z.looseObject({
  summary: z.string().default(""),
  allPassed: z.boolean().default(true),
  failingSummary: z.string().nullable().default(null),
});

const outputSchema = z.looseObject({
  overallGrade: z.string().default(""),
  summary: z.string().default(""),
  totalIssues: z.number().default(0),
  fixedIssues: z.number().default(0),
  remainingIssues: z.number().default(0),
  filesChanged: z.array(z.string()).default([]),
  allTestsPassing: z.boolean().default(false),
});

const inputSchema = z.object({
  prompt: z.string().default("Review the Go code in this codebase against https://go.dev/wiki/CodeReviewComments and provide a harsh grading."),
  maxIterations: z.number().default(10),
});

const { Workflow, Task, Sequence, Loop, smithers, outputs } = createSmithers({
  input: inputSchema,
  review: reviewOutputSchema,
  fix: fixOutputSchema,
  validate: validateOutputSchema,
  output: outputSchema,
});

function runValidation(): { summary: string; allPassed: boolean; failingSummary: string | null } {
  const parts: string[] = [];
  let allPassed = true;

  const run = (name: string, cmd: string, cwd: string) => {
    try {
      execSync(cmd, { cwd, encoding: "utf-8", stdio: "pipe", timeout: 120_000 });
      parts.push(`${name}: PASS`);
    } catch (e: any) {
      allPassed = false;
      const stdout = e.stdout ? String(e.stdout).slice(0, 4000) : "";
      const stderr = e.stderr ? String(e.stderr).slice(0, 4000) : "";
      parts.push(`${name}: FAIL\n${stdout}\n${stderr}`);
    }
  };

  run("go test", "go test -v ./...", "src");
  run("go vet", "go vet ./...", "src");

  return { summary: parts.join("\n\n"), allPassed, failingSummary: allPassed ? null : parts.join("\n\n") };
}

export default smithers((ctx) => {
  const prompt = ctx.input.prompt;
  const maxIterations = ctx.input.maxIterations;

  const review = ctx.outputMaybe("review", { nodeId: "review" });
  const fixes = ctx.outputs.fix ?? [];
  const lastValidate = ctx.latest("validate", "fix:validate");

  // Build remaining issues list
  const allIssues = review?.issues ?? [];
  const severityOrder = { critical: 0, major: 1, minor: 2, nit: 3 };
  const sortedIssues = [...allIssues].sort((a: any, b: any) => {
    const diff = severityOrder[a.severity as keyof typeof severityOrder] - severityOrder[b.severity as keyof typeof severityOrder];
    if (diff !== 0) return diff;
    return (a.category ?? "").localeCompare(b.category ?? "");
  });

  const fixedIds = new Set(fixes.map((f: any) => f.issueId).filter(Boolean));
  const remaining = sortedIssues.filter((i: any) => !fixedIds.has(i.id));
  const remainingCriticalMajor = remaining.filter((i: any) => i.severity === "critical" || i.severity === "major");
  const nextIssue = remainingCriticalMajor[0] ?? remaining[0];

  // Build feedback for fix agent
  const feedbackParts: string[] = [];
  if (review) {
    feedbackParts.push(`OVERALL GRADE: ${review.overallGrade}\n${review.summary}\n`);
    feedbackParts.push(`PROGRESS: ${fixedIds.size}/${allIssues.length} issues fixed. ${remaining.length} remaining.`);
  }
  if (nextIssue) {
    feedbackParts.push(`\nNEXT ISSUE TO FIX (pick ONLY this one):\nID: ${nextIssue.id}\nSEVERITY: ${nextIssue.severity}\nCATEGORY: ${nextIssue.category}\nFILE: ${nextIssue.file}${nextIssue.lineHint ? `\nLINE: ${nextIssue.lineHint}` : ""}\nDESCRIPTION: ${nextIssue.description}`);
    if (nextIssue.remediation) feedbackParts.push(`REMEDIATION: ${nextIssue.remediation}`);
  }
  if (lastValidate && !lastValidate.allPassed && lastValidate.failingSummary) {
    feedbackParts.push(`\nVALIDATION FAILED — FIX THIS FIRST:\n${lastValidate.failingSummary}`);
  }
  const feedback = feedbackParts.join("\n\n");

  // Done when review ran, no critical/major left, and last validation passed
  const noMoreCriticalMajor = remainingCriticalMajor.length === 0;
  const lastValidationOk = lastValidate === undefined || lastValidate.allPassed;
  const done = review !== undefined && noMoreCriticalMajor && (fixes.length === 0 || lastValidationOk);

  return (
    <Workflow name="go-review-fix">
      <Sequence>
        <Task id="review" output={reviewOutputSchema} agent={agents.reviewer} timeoutMs={1_800_000} heartbeatTimeoutMs={600_000}>
          <GoReviewPrompt prompt={prompt} />
        </Task>

        <Loop id="fix-loop" until={done} maxIterations={maxIterations} onMaxReached="return-last">
          <Sequence>
            <Task id="fix:implement" output={fixOutputSchema} agent={agents.reviewer} timeoutMs={1_800_000} heartbeatTimeoutMs={600_000} skipIf={!nextIssue}>
              <GoFixPrompt prompt={feedback || "No more critical issues. Verify tests pass."} />
            </Task>
            <Task id="fix:validate" output={validateOutputSchema}>
              {runValidation}
            </Task>
          </Sequence>
        </Loop>

        <Task id="output" output={outputs.output}>
          {() => ({
            overallGrade: review?.overallGrade ?? "",
            summary: review?.summary ?? "",
            totalIssues: allIssues.length,
            fixedIssues: fixedIds.size,
            remainingIssues: remaining.length,
            filesChanged: [...new Set(fixes.flatMap((f: any) => f.filesChanged ?? []))],
            allTestsPassing: lastValidate ? lastValidate.allPassed : true,
          })}
        </Task>
      </Sequence>
    </Workflow>
  );
});
