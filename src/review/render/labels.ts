import type { Category, Finding, ReviewedFinding, Severity } from "../../core/types.js";

const SEVERITY_LABELS: Readonly<Record<Severity, string>> = {
  critical: "🔴 Critical",
  high: "🟠 High",
  medium: "🟡 Medium",
  low: "🔵 Low",
};

const CATEGORY_LABELS: Readonly<Record<Category, string>> = {
  secret: "🔑 Secret",
  security: "🔒 Security",
  logic: "🐛 Logic",
  concurrency: "🔀 Concurrency",
  "error-handling": "🚨 Error handling",
  performance: "⚡ Performance",
  accessibility: "♿ Accessibility",
};

export function renderBadges(finding: Pick<Finding, "severity" | "category">): string {
  return `_${CATEGORY_LABELS[finding.category]}_ | _${SEVERITY_LABELS[finding.severity]}_`;
}

export function describeLines({ line, endLine }: Pick<ReviewedFinding, "line" | "endLine">): string {
  return endLine !== null ? `lines ${String(line)} to ${String(endLine)}` : `line ${String(line)}`;
}
