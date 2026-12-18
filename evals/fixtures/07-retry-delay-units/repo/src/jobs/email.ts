import { scheduleRetry } from "../retry";

export function retryEmail(send: () => void): void {
  scheduleRetry(send, 5000);
}
