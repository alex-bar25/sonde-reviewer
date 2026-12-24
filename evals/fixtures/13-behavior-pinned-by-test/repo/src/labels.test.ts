import { describe, expect, it } from "vitest";
import { normalizeLabel } from "./labels";
import { buildSyncRequest } from "./sync";

describe("normalizeLabel", () => {
  it("trims surrounding spaces", () => {
    expect(normalizeLabel("  bug ")).toBe("bug");
  });

  it("sends the exact names the tracker API knows, which are case-sensitive", () => {
    const typedByUser = [
      " Needs Review ",
      "UI",
    ];

    const labels = typedByUser.map((label) => normalizeLabel(label));

    const request = buildSyncRequest({
      project: "shop",
      dryRun: false,
      labels,
    });
    expect(request.labels).toEqual(["Needs Review", "UI"]);
  });
});
