import { scheduleRetry } from "../retry";

const SYNC_RETRY_DELAY_MS = 30_000;

export function retrySync(run: () => void): void {
  scheduleRetry(run, SYNC_RETRY_DELAY_MS);
}
