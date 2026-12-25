import type { DiffFile, ReviewedFinding, TokenUsage } from "../../core/types.js";
import { comesFromSecretFile } from "../secret-files.js";
import type { StaticToolReport } from "../security/exec.js";
import { buildAgentPrompt } from "./agent-prompt.js";
import { describeLines, renderBadges } from "./labels.js";
import { alertBox, collapsible, escapeLine, escapeMarkdown, fencedBlock, joinWithinLimit } from "./markdown.js";
import { REVIEW_MARKER } from "./markers.js";

export interface ReviewSummary {
  readonly headSha: string;
  readonly files: readonly DiffFile[];
  readonly findings: readonly ReviewedFinding[];
  readonly overLimit: readonly ReviewedFinding[];
  readonly repeatedCount: number;
  readonly failedAgents: readonly string[];
  readonly staticToolReports: readonly StaticToolReport[];
  readonly secretScanFailed: boolean;
  readonly usage: TokenUsage;
}

const MAX_REVIEW_LENGTH = 60_000;
const MAX_LISTED_FILES = 100;
const MAX_OVER_LIMIT_LENGTH = 30_000;
const ENTRY_SEPARATOR = "\n\n---\n\n";

const TOOL_STATUS = { ok: "ran", unavailable: "not installed", error: "failed, see the Action log" } as const;

const SCAN_FAILED_NOTICE = alertBox(
  "CAUTION",
  "**Review stopped.** The secret scan did not finish, so no code was sent to the model. See the Action log for the cause.",
);

function renderFile(file: DiffFile): string {
  const note = comesFromSecretFile(file) ? " (not sent to the model, it may hold secrets)" : "";
  return `\`${file.path.replace(/[`\r\n]/g, "")}\`${note}`;
}

function renderFailedAgents(roles: readonly string[]): string {
  return alertBox(
    "CAUTION",
    `This review is incomplete. These review agents failed: ${roles.join(", ")}. See the Action log for the cause.`,
  );
}

function renderOverLimit(findings: readonly ReviewedFinding[]): string {
  const entries = findings.map((finding) => {
    const location = `\`${finding.file.replaceAll("`", "")}\`, ${describeLines(finding)}`;
    return `${renderBadges(finding)}\n\n**${escapeLine(finding.title)}** (${location})\n\n${escapeMarkdown(finding.body)}`;
  });
  const shown: string[] = [];
  let length = 0;
  for (const entry of entries) {
    if (length + entry.length <= MAX_OVER_LIMIT_LENGTH) {
      shown.push(entry);
      length += entry.length + ENTRY_SEPARATOR.length;
    }
  }
  const hidden = entries.length - shown.length;
  if (hidden > 0) {
    shown.push(`and ${String(hidden)} more that do not fit here`);
  }
  const list = collapsible(`⚠️ More findings (${String(findings.length)})`, shown.join(ENTRY_SEPARATOR));
  return alertBox("CAUTION", `Some findings are over the comment limit and were not posted inline.\n\n${list}`);
}

function renderReviewInfo(summary: ReviewSummary): string {
  const files = summary.files.slice(0, MAX_LISTED_FILES);
  const hiddenFiles = summary.files.length - files.length;
  const facts = [
    `- **Commit:** ${summary.headSha.slice(0, 7)}`,
    ...summary.staticToolReports.map((report) => `- **${report.tool}:** ${TOOL_STATUS[report.status]}`),
    `- **Tokens:** ${String(summary.usage.inputTokens)} in, ${String(summary.usage.outputTokens)} out`,
    ...(summary.repeatedCount > 0 ? [`- **Already reported earlier:** ${String(summary.repeatedCount)}`] : []),
    `- **Files in this PR (${String(summary.files.length)}):**`,
    ...files.map((file) => `  - ${renderFile(file)}`),
    ...(hiddenFiles > 0 ? [`  - and ${String(hiddenFiles)} more`] : []),
  ];
  return `---\n\n${collapsible("ℹ️ Review info", facts.join("\n"))}`;
}

export function renderReviewBody(summary: ReviewSummary): string {
  const required = [
    `**Actionable comments posted: ${String(summary.findings.length)}**`,
    ...(summary.secretScanFailed ? [SCAN_FAILED_NOTICE] : []),
    ...(summary.failedAgents.length > 0 ? [renderFailedAgents(summary.failedAgents)] : []),
  ];
  const allFindings = [...summary.findings, ...summary.overLimit];
  const optional = [
    ...(summary.overLimit.length > 0 ? [renderOverLimit(summary.overLimit)] : []),
    ...(allFindings.length > 0
      ? [
          collapsible(
            "🤖 Prompt for all review comments with AI agents",
            fencedBlock("text", buildAgentPrompt(allFindings)),
          ),
        ]
      : []),
    renderReviewInfo(summary),
  ];
  return `${joinWithinLimit(required, optional, MAX_REVIEW_LENGTH)}\n\n${REVIEW_MARKER}`;
}
