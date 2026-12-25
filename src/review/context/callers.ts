import type { CodeSnippet } from "../../core/types.js";
import {
  blockAround,
  describeCalledSymbol,
  linesAround,
  selectCallSiteSnippets,
  sliceLines,
  type CallSite,
  type CallSiteBudget,
  type CallSiteSearch,
} from "./call-sites.js";
import type { ChangedSymbol } from "./changed-symbols.js";
import { isTestFile } from "./source-files.js";
import type { LineRange } from "./symbols.js";

const DEFAULT_CALLER_BUDGET: CallSiteBudget = { maxPerSymbol: 3, maxTotalTokens: 3000 };

function shownRange(site: CallSite): LineRange {
  const nearby = linesAround(site);
  const caller = blockAround(site, site.file.symbols.definitions) ?? nearby;
  return {
    startLine: Math.min(caller.startLine, nearby.startLine),
    endLine: Math.max(caller.endLine, nearby.endLine),
  };
}

function callerSnippet(site: CallSite, symbol: ChangedSymbol): CodeSnippet {
  const range = shownRange(site);
  return {
    path: site.file.path,
    startLine: range.startLine,
    content: sliceLines(site.file, range),
    reason: `Calls ${describeCalledSymbol(site, symbol)}.`,
  };
}

export function selectCallerSnippets(
  search: CallSiteSearch,
  budget: CallSiteBudget = DEFAULT_CALLER_BUDGET,
): CodeSnippet[] {
  return selectCallSiteSnippets({
    ...search,
    budget,
    accepts: ({ file }) => !isTestFile(file.path),
    toSnippet: callerSnippet,
  });
}
