import { db } from "./db";

export interface Project {
  readonly id: string;
  readonly name: string;
  readonly visibility: "public" | "private";
  readonly archivedAt: Date | null;
}

export const projects = {
  async update(projectId: string, changes: Partial<Omit<Project, "id">>): Promise<Project> {
    return db.table<Project>("projects").update(projectId, changes);
  },
};
