const ZERO_WIDTH_SPACE = String.fromCodePoint(0x200b);
const FENCE_LINE = /^ {0,3}(?:`{3,}|~{3,})/gm;

export function escapeMarkdown(text: string): string {
  const escaped = text.replace(
    /<(?=[a-z/!?])|@(?=\w)|&(?=#|commat;)|!(?=\[)/gi,
    (character) => character + ZERO_WIDTH_SPACE,
  );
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
