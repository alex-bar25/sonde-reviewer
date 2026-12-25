import { archiveProject } from "./handlers/projects/archive";
import { renameProject } from "./handlers/projects/rename";
import { setVisibility } from "./handlers/projects/visibility";
import { router } from "./lib/http";

router.post("/projects/:projectId/archive", archiveProject);
router.put("/projects/:projectId/name", renameProject);
router.put("/projects/:projectId/visibility", setVisibility);
