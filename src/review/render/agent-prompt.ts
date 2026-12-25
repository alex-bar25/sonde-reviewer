import type { ReviewedFinding } from "../../core/types.js";
import { describeLines } from "./labels.js";

const INSTRUCTIONS =
  "Check each finding below against the current code first. Fix only what is still wrong, and keep the change small.";

function describeFinding(finding: ReviewedFinding): string {
  const lines = describeLines(finding);
  const paragraphs = [`In ${finding.file}, ${lines}: ${finding.title}`, finding.body];
  if (finding.fix !== null) {
    paragraphs.push(`Suggested replacement for ${lines}:\n${finding.fix.replacement}`);
  }
  return paragraphs.join("\n\n");
}

export function buildAgentPrompt(findings: readonly ReviewedFinding[]): string {
  return [INSTRUCTIONS, ...findings.map(describeFinding)].join("\n\n---\n\n");
}
