import { setCache } from "./cache";

export function rememberSession(sessionId: string, userId: string): void {
  setCache(`session:${sessionId}`, userId, 3600);
}
