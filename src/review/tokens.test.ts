import { decode } from "gpt-tokenizer";
import { describe, expect, it } from "vitest";
import { encodeText } from "./tokens.js";

describe("encodeText", () => {
  it.each(["<|endoftext|>", "<|im_start|>", "<|endofprompt|>"])("treats %s as ordinary text", (marker) => {
    const text = `const stop = "${marker}";`;
    const tokens = encodeText(text);

    expect(tokens.length).toBeGreaterThan(encodeText('const stop = "";').length);
    expect(decode(tokens)).toBe(text);
  });
});
