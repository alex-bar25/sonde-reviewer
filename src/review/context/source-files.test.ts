import { describe, expect, it } from "vitest";
import { isTestFile } from "./source-files.js";

describe("isTestFile", () => {
  it.each([
    "src/retry.test.ts",
    "src/retry.spec.tsx",
    "test/retry.int.test.ts",
    "src/__tests__/retry.js",
    "tests/a.ts",
    "spec/support/orders.rb",
    "gems/billing/spec/support/orders.rb",
    "spec/ordersSpec.js",
    "shop/test_orders.py",
    "shop/tests.py",
    "shop/conftest.py",
    "Shop.Tests/Fakes.cs",
    "src/Shop.UnitTests/Orders/Fakes.cs",
    "src/it/java/shop/OrderIT.java",
    "src/orders/tests.rs",
  ])("accepts %s", (path) => {
    expect(isTestFile(path)).toBe(true);
  });

  it.each([
    "src/retry.ts",
    "src/testing.ts",
    "src/latest/retry.ts",
    "src/contest.ts",
    "src/spec/loader.ts",
    "src/Shop.Contests/Order.cs",
    "src/Audit.java",
    "shop/contests.py",
  ])("rejects %s", (path) => {
    expect(isTestFile(path)).toBe(false);
  });
});
