import type { ReviewedFinding, SuggestedFix } from "../../core/types.js";
import { buildAgentPrompt } from "./agent-prompt.js";
import { renderBadges } from "./labels.js";
import { alertBox, collapsible, escapeLine, escapeMarkdown, fencedBlock, joinWithinLimit } from "./markdown.js";
import { findingMarker } from "./markers.js";

const MAX_TITLE_LENGTH = 300;
const MAX_BODY_LENGTH = 20_000;
const MAX_COMMENT_LENGTH = 60_000;

const SUGGESTION_NOTICE = alertBox(
  "IMPORTANT",
  "Read this change before you commit it. Check that it replaces the right lines, that nothing is missing, and that your tests still pass.",
);

function renderDiff({ original, replacement }: SuggestedFix): string {
  const removed = original.split("\n").map((line) => `-${line}`);
  const added = replacement.length > 0 ? replacement.split("\n").map((line) => `+${line}`) : [];
  return fencedBlock("diff", [...removed, ...added].join("\n"));
}

function renderFix(fix: SuggestedFix): string[] {
  const suggestion = fencedBlock("suggestion", fix.replacement);
  return [renderDiff(fix), collapsible("📝 Committable suggestion", `${SUGGESTION_NOTICE}\n\n${suggestion}`)];
}

export function renderInlineComment(finding: ReviewedFinding): string {
  const required = [
    renderBadges(finding),
    `**${escapeLine(finding.title.slice(0, MAX_TITLE_LENGTH))}**`,
    escapeMarkdown(finding.body.slice(0, MAX_BODY_LENGTH)),
  ];
  const optional = [
    ...(finding.fix !== null ? renderFix(finding.fix) : []),
    collapsible("🤖 Prompt for AI agents", fencedBlock("text", buildAgentPrompt([finding]))),
  ];
  return `${joinWithinLimit(required, optional, MAX_COMMENT_LENGTH)}\n\n${findingMarker(finding)}`;
}
