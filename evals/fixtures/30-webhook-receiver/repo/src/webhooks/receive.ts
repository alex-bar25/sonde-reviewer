import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { WebhookDeps } from "./deps";

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

export async function receiveWebhook(request: Request, deps: WebhookDeps): Promise<Response> {
  const body = await request.text();
  const expected = createHmac("sha256", deps.secret).update(body).digest("hex");
  const received = request.headers.get("x-payment-signature") ?? "";
  if (!timingSafeEqual(digest(received), digest(expected))) {
    return new Response(null, { status: 401 });
  }

  void deps.stats.countDelivery().catch((error: unknown) => {
    deps.logger.warn({ error }, "Could not count a webhook delivery");
  });
  await deps.queue.enqueue(body);
  return new Response(null, { status: 202 });
}
