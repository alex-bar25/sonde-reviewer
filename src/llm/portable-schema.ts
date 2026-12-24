import type { JSONSchema7 } from "ai";

const VALUE_LIMIT_KEYWORDS: ReadonlySet<string> = new Set([
  "minLength",
  "maxLength",
  "pattern",
  "format",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minItems",
  "maxItems",
  "uniqueItems",
]);

type SchemaNode = JSONSchema7 | boolean;

function stripNode(node: SchemaNode): SchemaNode {
  return typeof node === "boolean" ? node : withoutValueLimits(node);
}

export function withoutValueLimits(schema: JSONSchema7): JSONSchema7 {
  const kept: JSONSchema7 = Object.fromEntries(
    Object.entries(schema).filter(([keyword]) => !VALUE_LIMIT_KEYWORDS.has(keyword)),
  );
  if (schema.properties !== undefined) {
    kept.properties = Object.fromEntries(
      Object.entries(schema.properties).map(([name, property]) => [name, stripNode(property)]),
    );
  }
  if (schema.items !== undefined) {
    kept.items = Array.isArray(schema.items) ? schema.items.map(stripNode) : stripNode(schema.items);
  }
  if (schema.anyOf !== undefined) {
    kept.anyOf = schema.anyOf.map(stripNode);
  }
  return kept;
}
