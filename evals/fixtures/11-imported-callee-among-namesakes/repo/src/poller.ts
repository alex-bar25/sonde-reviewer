import { fetchStatus } from "./status.js";
import { wait } from "./time/wait.js";

const POLL_INTERVAL_SECONDS = 30;

export async function pollUntilDone(jobId: string): Promise<void> {
  while ((await fetchStatus(jobId)) !== "done") {
    await wait(POLL_INTERVAL_SECONDS);
  }
}
