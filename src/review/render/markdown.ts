const CODE_SEGMENT = /(^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\2[`~]* *$|(?<![\\`])`[^`\n]+`(?!`))/m;
const FENCE_LINE = /^ {0,3}(?:`{3,}|~{3,})/gm;
const ZERO_WIDTH_SPACE = "\u{200b}";

function escapeProse(text: string): string {
  return text.replace(/<(?=[a-z/!?])/gi, "&lt;").replace(/@(?=\w)/g, `@${ZERO_WIDTH_SPACE}`);
}

export function escapeMarkdown(text: string): string {
  let escaped = "";
  let rest = text;
  for (let match = CODE_SEGMENT.exec(rest); match !== null; match = CODE_SEGMENT.exec(rest)) {
    escaped += escapeProse(rest.slice(0, match.index)) + match[0];
    rest = rest.slice(match.index + match[0].length);
  }
  escaped += escapeProse(rest);
  const hasOpenFence = (escaped.match(FENCE_LINE)?.length ?? 0) % 2 === 1;
  return hasOpenFence ? `${escaped}\n\`\`\`` : escaped;
}

export function escapeLine(text: string): string {
  return escapeMarkdown(text.replace(/\s+/g, " ").trim());
}

export function fencedBlock(language: string, content: string): string {
  const longestRun = Math.max(2, ...[...content.matchAll(/`+/g)].map(([run]) => run.length));
  const fence = "`".repeat(longestRun + 1);
  return `${fence}${language}\n${content}\n${fence}`;
}

export function collapsible(summary: string, content: string): string {
  return `<details>\n<summary>${summary}</summary>\n\n${content}\n\n</details>`;
}

export function alertBox(kind: "CAUTION" | "IMPORTANT", content: string): string {
  return [`[!${kind}]`, ...content.split("\n")].map((line) => `> ${line}`.trimEnd()).join("\n");
}

export function joinWithinLimit(required: readonly string[], optional: readonly string[], maxLength: number): string {
  const sections = [...required];
  for (const section of optional) {
    if ([...sections, section].join("\n\n").length <= maxLength) {
      sections.push(section);
    }
  }
  return sections.join("\n\n");
}
