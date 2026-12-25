import type { HandlerContext } from "../../lib/http";
import { requireProjectRole } from "../../lib/permissions";
import { projects } from "../../lib/projects";

export async function archiveProject({ user, params }: HandlerContext): Promise<Response> {
  const projectId = params["projectId"] ?? "";
  await requireProjectRole(user, projectId, "owner");

  const project = await projects.update(projectId, { archivedAt: new Date() });
  return Response.json(project);
}
