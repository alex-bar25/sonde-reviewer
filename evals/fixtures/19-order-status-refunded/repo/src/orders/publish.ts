import statusTopics from "../../config/status-topics.json";
import { broker } from "../broker";

const TOPICS: Readonly<Record<string, string>> = statusTopics;

function topicFor(status: string): string {
  const topic = TOPICS[status];
  if (topic === undefined) {
    throw new Error(`Unknown order status ${status}`);
  }
  return topic;
}

export async function publishStatus(orderId: string, status: string): Promise<void> {
  await broker.send(topicFor(status), { orderId, status });
}
