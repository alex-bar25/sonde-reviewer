import type { HandlerContext } from "../../lib/http";
import { projects } from "../../lib/projects";

export async function setVisibility({ params, body }: HandlerContext): Promise<Response> {
  const projectId = params["projectId"] ?? "";

  const visibility = body["visibility"];
  if (visibility !== "public" && visibility !== "private") {
    return Response.json({ error: "Visibility must be public or private" }, { status: 400 });
  }

  const project = await projects.update(projectId, { visibility });
  return Response.json(project);
}
