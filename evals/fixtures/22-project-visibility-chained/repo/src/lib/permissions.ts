import { ForbiddenError } from "./errors";
import type { User } from "./http";
import { memberships } from "./memberships";

const RANK = { viewer: 0, editor: 1, admin: 2, owner: 3 };

export type Role = keyof typeof RANK;

export async function requireProjectRole(user: User, projectId: string, role: Role): Promise<void> {
  const membership = await memberships.find(user.id, projectId);
  if (membership === undefined || RANK[membership.role] < RANK[role]) {
    throw new ForbiddenError();
  }
}
