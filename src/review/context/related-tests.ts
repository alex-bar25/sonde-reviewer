import path from "node:path";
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
import { isTestFile, type SourceFile } from "./source-files.js";

const RELATED_TEST_BUDGET: CallSiteBudget = { maxPerSymbol: 2, maxTotalTokens: 1500 };
const TEST_NAME_AFFIXES = /^test_|_(test|spec)$|(Tests?|IT)$/g;

function coversFile(testFile: SourceFile, changedPath: string): boolean {
  const importsChangedFile = [...testFile.imports.values()].some((imported) => imported.path === changedPath);
  const { dir: changedDir, name: changedName } = path.posix.parse(changedPath);
  const { dir: testDir, name: testName } = path.posix.parse(testFile.path);
  const testsItsFolder =
    testName === "tests" && [changedDir, path.posix.join(changedDir, changedName)].includes(testDir);
  return (
    importsChangedFile ||
    testsItsFolder ||
    testName.startsWith(`${changedName}.`) ||
    testName.replace(TEST_NAME_AFFIXES, "") === changedName
  );
}

function relatedTestSnippet(site: CallSite, symbol: ChangedSymbol): CodeSnippet {
  const range = blockAround(site, site.file.symbols.testCases) ?? linesAround(site);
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
