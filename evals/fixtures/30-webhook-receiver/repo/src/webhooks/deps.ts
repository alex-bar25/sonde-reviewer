export interface WebhookDeps {
  readonly secret: string;
  readonly queue: { enqueue(body: string): Promise<void> };
  readonly stats: { countDelivery(): Promise<void> };
  readonly logger: { warn(details: object, message: string): void };
}
