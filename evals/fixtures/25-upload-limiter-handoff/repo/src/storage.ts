import { env } from "./env";

export const storage = {
  async put(key: string, content: Uint8Array): Promise<string> {
    const url = new URL(key, env.storageUrl);
    const response = await fetch(url, { method: "PUT", body: content });
    if (!response.ok) {
      throw new Error(`Upload of ${key} failed with status ${String(response.status)}`);
    }
    return url.href;
  },
};
