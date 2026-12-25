import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { Language, Parser, Query, type Node } from "web-tree-sitter";
import GRAMMAR_FILES from "./grammar-files.json" with { type: "json" };
import { grammarFor, LANGUAGE_PATTERNS, type GrammarName } from "./languages.js";

export interface LineRange {
  readonly startLine: number;
  readonly endLine: number;
}

export interface SymbolDefinition extends LineRange {
  readonly name: string;
}

const REFERENCE_KINDS = ["call", "member", "new"] as const;

type ReferenceKind = (typeof REFERENCE_KINDS)[number];

export interface SymbolReference {
  readonly name: string;
  readonly line: number;
  readonly kind: ReferenceKind;
}

export interface ImportBinding {
  readonly localName: string;
  readonly importedName: string;
  readonly specifier: string;
}

export interface FileSymbols {
  readonly definitions: readonly SymbolDefinition[];
  readonly references: readonly SymbolReference[];
  readonly imports: readonly ImportBinding[];
  readonly testCases: readonly LineRange[];
}

export type SymbolExtractor = (filePath: string, source: string) => FileSymbols | undefined;

interface Grammar {
  readonly language: Language;
  readonly definitions: Query;
  readonly references: Query;
  readonly imports: Query | undefined;
  readonly testCases: Query;
}

const RUNTIME_WASM = "web-tree-sitter/web-tree-sitter.wasm";

const requireFromHere = createRequire(import.meta.url);

function resolveWasmPath(specifier: string): string {
  const bundledPath = path.resolve(import.meta.dirname, "wasm", path.basename(specifier));
  return existsSync(bundledPath) ? bundledPath : requireFromHere.resolve(specifier);
}

async function loadGrammar(name: GrammarName): Promise<Grammar> {
  const language = await Language.load(await readFile(resolveWasmPath(GRAMMAR_FILES[name])));
  const patterns = LANGUAGE_PATTERNS[name];
  return {
    language,
    definitions: new Query(language, patterns.definitions),
    references: new Query(language, patterns.references),
    imports: patterns.imports !== undefined ? new Query(language, patterns.imports) : undefined,
    testCases: new Query(language, patterns.testCases),
  };
}

function lineRangeOf(node: Node): LineRange {
  return { startLine: node.startPosition.row + 1, endLine: node.endPosition.row + 1 };
}

function collectDefinitions(query: Query, root: Node): SymbolDefinition[] {
  return query.matches(root).flatMap((match) => {
    const definition = match.captures.find((capture) => capture.name === "definition")?.node;
    const name = match.captures.find((capture) => capture.name === "name")?.node;
    if (definition === undefined || name === undefined) {
      return [];
    }
    return [{ name: name.text, ...lineRangeOf(definition) }];
  });
}

function isReferenceKind(name: string): name is ReferenceKind {
  return REFERENCE_KINDS.some((kind) => kind === name);
}

function collectReferences(query: Query, root: Node): SymbolReference[] {
  return query
    .captures(root)
    .flatMap((capture) =>
      isReferenceKind(capture.name)
        ? [{ name: capture.node.text, line: capture.node.startPosition.row + 1, kind: capture.name }]
        : [],
    );
}

function collectImports(query: Query | undefined, root: Node): ImportBinding[] {
  return (query?.matches(root) ?? []).flatMap((match) => {
    const textOf = (name: string) => match.captures.find((capture) => capture.name === name)?.node.text;
    const specifier = textOf("specifier");
    const imported = textOf("imported");
    const localName = textOf("local") ?? imported;
    if (specifier === undefined || localName === undefined) {
      return [];
    }
    const importedName = imported === undefined || imported === "default" ? localName : imported;
    return [{ localName, importedName, specifier }];
  });
}

function collectTestCases(query: Query, root: Node): LineRange[] {
  return query
    .captures(root)
    .filter((capture) => capture.name === "testCase")
    .map((capture) => lineRangeOf(capture.node));
}

let runtimeReady: Promise<void> | undefined;
const loadedGrammars = new Map<GrammarName, Promise<Grammar>>();

async function requireGrammar(name: GrammarName): Promise<[GrammarName, Grammar]> {
  const grammar = loadedGrammars.get(name) ?? loadGrammar(name);
  loadedGrammars.set(name, grammar);
  return [name, await grammar];
}

export async function loadSymbolExtractor(filePaths: Iterable<string>): Promise<SymbolExtractor> {
  runtimeReady ??= Parser.init({ locateFile: () => resolveWasmPath(RUNTIME_WASM) });
  await runtimeReady;
  const names = new Set([...filePaths].flatMap((filePath) => grammarFor(filePath) ?? []));
  const grammars = new Map(await Promise.all([...names].map(requireGrammar)));
  const parser = new Parser();

  return (filePath, source) => {
    const grammarName = grammarFor(filePath);
    const grammar = grammarName !== undefined ? grammars.get(grammarName) : undefined;
    if (grammar === undefined) {
      return undefined;
    }
    parser.setLanguage(grammar.language);
    const tree = parser.parse(source);
    if (tree === null) {
      return undefined;
    }
    try {
      return {
        definitions: collectDefinitions(grammar.definitions, tree.rootNode),
        references: collectReferences(grammar.references, tree.rootNode),
        imports: collectImports(grammar.imports, tree.rootNode),
        testCases: collectTestCases(grammar.testCases, tree.rootNode),
      };
    } finally {
      tree.delete();
    }
  };
}
