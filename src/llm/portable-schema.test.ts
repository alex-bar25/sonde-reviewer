import { describe, expect, it } from "vitest";
import { withoutValueLimits } from "./portable-schema.js";

describe("withoutValueLimits", () => {
  it("drops value limits at every level and keeps the structure", () => {
    const schema = withoutValueLimits({
      type: "object",
      additionalProperties: false,
      required: ["findings"],
      properties: {
        findings: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            required: ["line", "severity", "note"],
            properties: {
              line: { type: "integer", exclusiveMinimum: 0, maximum: 9007199254740991 },
              severity: { type: "string", enum: ["high", "low"] },
              note: { anyOf: [{ type: "string", minLength: 1 }, { type: "null" }] },
            },
          },
        },
      },
    });

    expect(schema).toEqual({
      type: "object",
      additionalProperties: false,
      required: ["findings"],
      properties: {
        findings: {
          type: "array",
          items: {
            type: "object",
            required: ["line", "severity", "note"],
            properties: {
              line: { type: "integer" },
              severity: { type: "string", enum: ["high", "low"] },
              note: { anyOf: [{ type: "string" }, { type: "null" }] },
            },
          },
        },
      },
    });
  });

  it("keeps properties whose names match a limit keyword", () => {
    expect(withoutValueLimits({ type: "object", properties: { format: { type: "string", format: "uri" } } })).toEqual({
      type: "object",
      properties: { format: { type: "string" } },
    });
  });
});
