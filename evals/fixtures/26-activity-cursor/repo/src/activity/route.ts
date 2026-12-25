import type { Database } from "../db";
import type { Session } from "../session";
import { listActivity } from "./feed";

export async function getActivity(db: Database, session: Session, url: URL): Promise<Response> {
  const cursor = url.searchParams.get("cursor");
  if (cursor !== null && Number.isNaN(Date.parse(cursor))) {
    return Response.json({ error: "Invalid cursor" }, { status: 400 });
  }
  return Response.json(await listActivity(db, session.accountId, cursor));
}
