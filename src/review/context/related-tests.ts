import path from "node:path";
import type { CodeSnippet } from "../../core/types.js";
import {
  describeCalledSymbol,
  linesAround,
  selectCallSiteSnippets,
  sliceLines,
  type CallSite,
  type CallSiteBudget,
  type CallSiteSearch,
} from "./call-sites.js";
import type { ChangedSymbol } from "./changed-symbols.js";
import { isTestFile, type SourceFile } from "./source-files.js";
import type { LineRange } from "./symbols.js";

const RELATED_TEST_BUDGET: CallSiteBudget = { maxPerSymbol: 2, maxTotalTokens: 1500 };
const MAX_TEST_CASE_LINES = 40;
const TEST_NAME_AFFIXES = /^test_|_(test|spec)$|Tests?$/g;

function coversFile(testFile: SourceFile, changedPath: string): boolean {
  const importsChangedFile = [...testFile.imports.values()].some((imported) => imported.path === changedPath);
  const changedName = path.posix.parse(changedPath).name;
  const testName = path.posix.parse(testFile.path).name;
  return (
    importsChangedFile ||
    testName.startsWith(`${changedName}.`) ||
    testName.replace(TEST_NAME_AFFIXES, "") === changedName
  );
}

function lineCount(range: LineRange): number {
  return range.endLine - range.startLine + 1;
}

function shownRange(site: CallSite): LineRange {
  const { line } = site.reference;
  const [testCase] = site.file.symbols.testCases
    .filter((range) => range.startLine <= line && line <= range.endLine)
    .toSorted((left, right) => lineCount(left) - lineCount(right));
  return testCase !== undefined && lineCount(testCase) <= MAX_TEST_CASE_LINES ? testCase : linesAround(site);
}

function relatedTestSnippet(site: CallSite, symbol: ChangedSymbol): CodeSnippet {
  const range = shownRange(site);
  return {
    path: site.file.path,
    startLine: range.startLine,
    content: sliceLines(site.file, range),
    reason: `Tests ${describeCalledSymbol(site, symbol)}.`,
  };
}

export function selectRelatedTestSnippets(search: CallSiteSearch): CodeSnippet[] {
  return selectCallSiteSnippets({
    ...search,
    budget: RELATED_TEST_BUDGET,
    accepts: ({ file }, symbol) => isTestFile(file.path) && coversFile(file, symbol.path),
    toSnippet: relatedTestSnippet,
  });
}
