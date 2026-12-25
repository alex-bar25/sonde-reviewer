import type { HandlerContext } from "../../lib/http";
import { requireProjectRole } from "../../lib/permissions";
import { projects } from "../../lib/projects";

const badRequest = () => Response.json({ error: "Visibility must be public or private" }, { status: 400 });

export const setVisibility = ({
  user,
  params: { projectId = "" },
  body: { visibility },
}: HandlerContext): Promise<Response> =>
  requireProjectRole(user, projectId, "admin").then(async () =>
    visibility === "public" || visibility === "private"
      ? Response.json(await projects.update(projectId, { visibility }))
      : badRequest(),
  );
