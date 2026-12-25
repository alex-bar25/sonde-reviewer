import type { HandlerContext } from "../../lib/http";
import { requireProjectRole } from "../../lib/permissions";
import { projects } from "../../lib/projects";

export async function renameProject({ user, params, body }: HandlerContext): Promise<Response> {
  const projectId = params["projectId"] ?? "";
  await requireProjectRole(user, projectId, "admin");

  const name = (body["name"] ?? "").trim();
  if (name.length === 0) {
    return Response.json({ error: "Name is required" }, { status: 400 });
  }

  const project = await projects.update(projectId, { name });
  return Response.json(project);
}
