import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { Language, Parser, Query, type Node } from "web-tree-sitter";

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

type GrammarName = "typescript" | "tsx" | "javascript";

interface Grammar {
  readonly language: Language;
  readonly definitions: Query;
  readonly references: Query;
  readonly imports: Query;
  readonly testCases: Query;
}

const GRAMMAR_BY_EXTENSION: ReadonlyMap<string, GrammarName> = new Map([
  [".ts", "typescript"],
  [".mts", "typescript"],
  [".cts", "typescript"],
  [".tsx", "tsx"],
  [".js", "javascript"],
  [".mjs", "javascript"],
  [".cjs", "javascript"],
  [".jsx", "javascript"],
]);

const RUNTIME_WASM = "web-tree-sitter/web-tree-sitter.wasm";

const GRAMMAR_WASM: Readonly<Record<GrammarName, string>> = {
  typescript: "@vscode/tree-sitter-wasm/wasm/tree-sitter-typescript.wasm",
  tsx: "@vscode/tree-sitter-wasm/wasm/tree-sitter-tsx.wasm",
  javascript: "@vscode/tree-sitter-wasm/wasm/tree-sitter-javascript.wasm",
};

const JAVASCRIPT_DEFINITION_PATTERNS = `
(function_declaration name: (identifier) @name) @definition
(generator_function_declaration name: (identifier) @name) @definition
(class_declaration name: (_) @name) @definition
(method_definition name: (property_identifier) @name) @definition
(variable_declarator name: (identifier) @name value: [(arrow_function) (function_expression)]) @definition
`;

const TYPESCRIPT_DEFINITION_PATTERNS = `${JAVASCRIPT_DEFINITION_PATTERNS}
(abstract_class_declaration name: (_) @name) @definition
`;

const REFERENCE_PATTERNS = `
(call_expression function: (identifier) @call)
(call_expression function: (member_expression property: (property_identifier) @member))
(new_expression constructor: (identifier) @new)
`;

const JSX_REFERENCE_PATTERNS = `${REFERENCE_PATTERNS}
((jsx_opening_element name: (identifier) @call) (#match? @call "^[A-Z]"))
((jsx_self_closing_element name: (identifier) @call) (#match? @call "^[A-Z]"))
`;

const TEST_CASE_PATTERNS = `
((call_expression function: [
  (identifier) @runner
  (member_expression object: (identifier) @runner)
  (call_expression function: (member_expression object: (identifier) @runner))
]) @testCase (#match? @runner "^(it|test)$"))
`;

const IMPORT_PATTERNS = `
(import_statement
  (import_clause (identifier) @local)
  source: (string (string_fragment) @specifier))
(import_statement
  (import_clause (named_imports (import_specifier name: (_) @imported alias: (identifier)? @local)))
  source: (string (string_fragment) @specifier))
`;

const requireFromHere = createRequire(import.meta.url);

function resolveWasmPath(specifier: string): string {
  const bundledPath = path.resolve(import.meta.dirname, "wasm", path.basename(specifier));
  return existsSync(bundledPath) ? bundledPath : requireFromHere.resolve(specifier);
}

export function isSupportedSourceFile(filePath: string): boolean {
  return GRAMMAR_BY_EXTENSION.has(path.extname(filePath));
}

async function loadGrammar(name: GrammarName): Promise<Grammar> {
  const language = await Language.load(await readFile(resolveWasmPath(GRAMMAR_WASM[name])));
  const definitionPatterns = name === "javascript" ? JAVASCRIPT_DEFINITION_PATTERNS : TYPESCRIPT_DEFINITION_PATTERNS;
  return {
    language,
    definitions: new Query(language, definitionPatterns),
    references: new Query(language, name === "typescript" ? REFERENCE_PATTERNS : JSX_REFERENCE_PATTERNS),
    imports: new Query(language, IMPORT_PATTERNS),
    testCases: new Query(language, TEST_CASE_PATTERNS),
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

function collectImports(query: Query, root: Node): ImportBinding[] {
  return query.matches(root).flatMap((match) => {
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

async function createSymbolExtractor(): Promise<SymbolExtractor> {
  await Parser.init({ locateFile: () => resolveWasmPath(RUNTIME_WASM) });
  const [typescript, tsx, javascript] = await Promise.all([
    loadGrammar("typescript"),
    loadGrammar("tsx"),
    loadGrammar("javascript"),
  ]);
  const grammars: Readonly<Record<GrammarName, Grammar>> = { typescript, tsx, javascript };
  const parser = new Parser();

  return (filePath, source) => {
    const grammarName = GRAMMAR_BY_EXTENSION.get(path.extname(filePath));
    if (grammarName === undefined) {
      return undefined;
    }
    const grammar = grammars[grammarName];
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

let extractorPromise: Promise<SymbolExtractor> | undefined;

export function loadSymbolExtractor(): Promise<SymbolExtractor> {
  extractorPromise ??= createSymbolExtractor();
  return extractorPromise;
}
