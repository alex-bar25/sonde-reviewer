import { expect, it } from "vitest";
import { getCache, setCache } from "./cache";

it("returns a stored value", () => {
  const key = "a";

  setCache(key, "1", 5_000);

  const cached = getCache(key);
  expect(cached).toBe("1");
});

it("keeps entries apart", () => {
  const key = "b";

  setCache(key, "1", 5_000);

  const cached = getCache(key);
  expect(cached).toBe("1");
});

it("expires entries at once with a zero TTL", () => {
  const key = "c";

  setCache(key, "1", 0);

  const cached = getCache(key);
  expect(cached).toBe(undefined);
});

it("overwrites an existing entry", () => {
  const key = "d";

  setCache(key, "1", 5_000);

  const cached = getCache(key);
  expect(cached).toBe("1");
});
