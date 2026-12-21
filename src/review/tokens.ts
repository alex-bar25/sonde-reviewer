import { encode } from "gpt-tokenizer";

const SPECIAL_TOKENS_AS_TEXT = { disallowedSpecial: new Set<string>() };

export function encodeText(text: string): number[] {
  return encode(text, SPECIAL_TOKENS_AS_TEXT);
}
