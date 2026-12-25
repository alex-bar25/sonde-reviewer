import path from "node:path";
import GRAMMAR_FILES from "./grammar-files.json" with { type: "json" };

export type GrammarName = keyof typeof GRAMMAR_FILES;

interface LanguagePatterns {
  readonly definitions: string;
  readonly references: string;
  readonly testCases: string;
  readonly imports?: string;
}

const JAVASCRIPT_DEFINITIONS = `
(function_declaration name: (identifier) @name) @definition
(generator_function_declaration name: (identifier) @name) @definition
(class_declaration name: (_) @name) @definition
((method_definition name: (property_identifier) @name) @definition (#not-eq? @name "constructor"))
(class_declaration name: (_) @name
  body: (class_body (method_definition name: (property_identifier) @constructor) @definition)
  (#eq? @constructor "constructor"))
(variable_declarator name: (identifier) @name value: [(arrow_function) (function_expression)]) @definition
`;

const TYPESCRIPT_DEFINITIONS = `${JAVASCRIPT_DEFINITIONS}
(abstract_class_declaration name: (_) @name) @definition
`;

const JAVASCRIPT_REFERENCES = `
(call_expression function: (identifier) @call)
(call_expression function: (member_expression property: (property_identifier) @member))
(new_expression constructor: (identifier) @new)
`;

const JSX_REFERENCES = `${JAVASCRIPT_REFERENCES}
((jsx_opening_element name: (identifier) @call) (#match? @call "^[A-Z]"))
((jsx_self_closing_element name: (identifier) @call) (#match? @call "^[A-Z]"))
`;

const JAVASCRIPT_TEST_CASES = `
((call_expression function: [
  (identifier) @runner
  (member_expression object: (identifier) @runner)
  (call_expression function: (member_expression object: (identifier) @runner))
]) @testCase (#match? @runner "^(it|test)$"))
`;

const JAVASCRIPT_IMPORTS = `
(import_statement
  (import_clause (identifier) @local)
  source: (string (string_fragment) @specifier))
(import_statement
  (import_clause (named_imports (import_specifier name: (_) @imported alias: (identifier)? @local)))
  source: (string (string_fragment) @specifier))
`;

export const LANGUAGE_PATTERNS: Readonly<Record<GrammarName, LanguagePatterns>> = {
  typescript: {
    definitions: TYPESCRIPT_DEFINITIONS,
    references: JAVASCRIPT_REFERENCES,
    testCases: JAVASCRIPT_TEST_CASES,
    imports: JAVASCRIPT_IMPORTS,
  },
  tsx: {
    definitions: TYPESCRIPT_DEFINITIONS,
    references: JSX_REFERENCES,
    testCases: JAVASCRIPT_TEST_CASES,
    imports: JAVASCRIPT_IMPORTS,
  },
  javascript: {
    definitions: JAVASCRIPT_DEFINITIONS,
    references: JSX_REFERENCES,
    testCases: JAVASCRIPT_TEST_CASES,
    imports: JAVASCRIPT_IMPORTS,
  },
  python: {
    definitions: `
((function_definition name: (identifier) @name) @definition (#not-eq? @name "__init__"))
(class_definition name: (identifier) @name) @definition
(class_definition name: (identifier) @name
  body: (block (function_definition name: (identifier) @constructor) @definition)
  (#eq? @constructor "__init__"))
`,
    references: `
(call function: (identifier) @call)
(call function: (attribute attribute: (identifier) @member))
`,
    testCases: `((function_definition name: (identifier) @runner) @testCase (#match? @runner "^test"))`,
  },
  go: {
    definitions: `
(function_declaration name: (identifier) @name) @definition
(method_declaration name: (field_identifier) @name) @definition
(type_spec name: (type_identifier) @name) @definition
`,
    references: `
(call_expression function: (identifier) @call)
(call_expression function: (selector_expression field: (field_identifier) @member))
(composite_literal type: [
  (type_identifier) @new
  (qualified_type name: (type_identifier) @new)
  (generic_type type: [(type_identifier) @new (qualified_type name: (type_identifier) @new)])
])
`,
    testCases: `((function_declaration name: (identifier) @runner) @testCase (#match? @runner "^Test"))`,
  },
  java: {
    definitions: `
(method_declaration name: (identifier) @name) @definition
(constructor_declaration name: (identifier) @name) @definition
(class_declaration name: (identifier) @name) @definition
(interface_declaration name: (identifier) @name) @definition
(enum_declaration name: (identifier) @name) @definition
(record_declaration name: (identifier) @name) @definition
`,
    references: `
(method_invocation !object name: (identifier) @call)
(method_invocation object: (_) name: (identifier) @member)
(object_creation_expression type: [
  (type_identifier) @new
  (scoped_type_identifier (type_identifier) @new .)
  (generic_type [(type_identifier) @new (scoped_type_identifier (type_identifier) @new .)])
])
`,
    testCases: `
((method_declaration (modifiers [
  (marker_annotation name: (identifier) @runner)
  (annotation name: (identifier) @runner)
])) @testCase (#match? @runner "^(Test|ParameterizedTest|RepeatedTest)$"))
`,
  },
  ruby: {
    definitions: `
((method name: (_) @name) @definition (#not-eq? @name "initialize"))
(singleton_method name: (_) @name) @definition
(class name: [(constant) @name (scope_resolution name: (constant) @name)]) @definition
(class name: [(constant) @name (scope_resolution name: (constant) @name)]
  body: (body_statement (method name: (identifier) @constructor) @definition)
  (#eq? @constructor "initialize"))
(module name: [(constant) @name (scope_resolution name: (constant) @name)]) @definition
`,
    references: `
(call !receiver method: (identifier) @call)
(call receiver: (_) method: (identifier) @member)
((call
  receiver: [(constant) @new (scope_resolution name: (constant) @new)]
  method: (identifier) @constructor)
  (#eq? @constructor "new"))
`,
    testCases: `
((call !receiver method: (identifier) @runner block: (_)) @testCase (#match? @runner "^(it|specify|test)$"))
((method name: (identifier) @runner) @testCase (#match? @runner "^test_"))
`,
  },
  rust: {
    definitions: `
((function_item name: (identifier) @name) @definition (#not-eq? @name "new"))
(impl_item type: [(type_identifier) @name (generic_type type: (type_identifier) @name)]
  body: (declaration_list (function_item name: (identifier) @constructor) @definition)
  (#eq? @constructor "new"))
(struct_item name: (type_identifier) @name) @definition
(enum_item name: (type_identifier) @name) @definition
(trait_item name: (type_identifier) @name) @definition
`,
    references: `
(call_expression function: (identifier) @call)
(call_expression function: (field_expression field: (field_identifier) @member))
(call_expression function: (scoped_identifier name: (identifier) @member))
((scoped_identifier
  path: [(identifier) @new (scoped_identifier name: (identifier) @new) (generic_type type: (type_identifier) @new)]
  name: (identifier) @constructor)
  (#eq? @constructor "new"))
(generic_function function: [
  (identifier) @call
  (field_expression field: (field_identifier) @member)
  (scoped_identifier name: (identifier) @member)
])
(struct_expression name: [
  (type_identifier) @new
  (scoped_type_identifier name: (type_identifier) @new)
  (generic_type_with_turbofish type: (type_identifier) @new)
])
`,
    testCases: `
((attribute_item (attribute [(identifier) (scoped_identifier)] @runner))
  . (function_item) @testCase
  (#match? @runner "(^|::)(test|rstest)$"))
`,
  },
  php: {
    definitions: `
(function_definition name: (name) @name) @definition
((method_declaration name: (name) @name) @definition (#not-eq? @name "__construct"))
(class_declaration name: (name) @name) @definition
(class_declaration name: (name) @name
  body: (declaration_list (method_declaration name: (name) @constructor) @definition)
  (#eq? @constructor "__construct"))
(interface_declaration name: (name) @name) @definition
(trait_declaration name: (name) @name) @definition
(enum_declaration name: (name) @name) @definition
`,
    references: `
(function_call_expression function: (name) @call)
(function_call_expression function: (qualified_name (name) @call))
(member_call_expression name: (name) @member)
(nullsafe_member_call_expression name: (name) @member)
(scoped_call_expression name: (name) @member)
(object_creation_expression [(name) @new (qualified_name (name) @new)])
`,
    testCases: `((method_declaration name: (name) @runner) @testCase (#match? @runner "^test"))`,
  },
  csharp: {
    definitions: `
(method_declaration name: (identifier) @name) @definition
(constructor_declaration name: (identifier) @name) @definition
(local_function_statement name: (identifier) @name) @definition
(class_declaration name: (identifier) @name) @definition
(interface_declaration name: (identifier) @name) @definition
(record_declaration name: (identifier) @name) @definition
(struct_declaration name: (identifier) @name) @definition
(enum_declaration name: (identifier) @name) @definition
`,
    references: `
(invocation_expression function: [(identifier) @call (generic_name (identifier) @call)])
(invocation_expression function: [
  (member_access_expression name: [(identifier) @member (generic_name (identifier) @member)])
  (conditional_access_expression
    (member_binding_expression name: [(identifier) @member (generic_name (identifier) @member)]))
])
(object_creation_expression type: [(identifier) @new (generic_name (identifier) @new)])
`,
    testCases: `
((method_declaration (attribute_list (attribute name: (identifier) @runner))) @testCase
  (#match? @runner "^(Fact|Theory|Test|TestMethod|TestCase)$"))
`,
  },
};

const GRAMMAR_BY_EXTENSION: ReadonlyMap<string, GrammarName> = new Map([
  [".ts", "typescript"],
  [".mts", "typescript"],
  [".cts", "typescript"],
  [".tsx", "tsx"],
  [".js", "javascript"],
  [".mjs", "javascript"],
  [".cjs", "javascript"],
  [".jsx", "javascript"],
  [".py", "python"],
  [".go", "go"],
  [".java", "java"],
  [".rb", "ruby"],
  [".rs", "rust"],
  [".php", "php"],
  [".cs", "csharp"],
]);

const JAVASCRIPT_FAMILY: ReadonlySet<GrammarName> = new Set(["typescript", "tsx", "javascript"]);

export function grammarFor(filePath: string): GrammarName | undefined {
  return GRAMMAR_BY_EXTENSION.get(path.extname(filePath));
}

export function shareLanguage(leftPath: string, rightPath: string): boolean {
  const left = grammarFor(leftPath);
  const right = grammarFor(rightPath);
  if (left === undefined || right === undefined) {
    return false;
  }
  return left === right || (JAVASCRIPT_FAMILY.has(left) && JAVASCRIPT_FAMILY.has(right));
}
