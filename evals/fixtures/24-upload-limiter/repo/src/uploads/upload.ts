import { createLimiter } from "../lib/limiter";
import { storage } from "../storage";

const MAX_CONCURRENT_UPLOADS = 4;
const limit = createLimiter(MAX_CONCURRENT_UPLOADS);

export function uploadFile(key: string, content: Uint8Array): Promise<string> {
  return limit(() => storage.put(key, content));
}
