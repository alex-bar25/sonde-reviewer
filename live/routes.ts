import { findUser, listUsers } from "./users";

export function firstPage(): Promise<unknown[]> {
  return listUsers(1);
}

export function userById(request: { params: { id: string } }): Promise<unknown[]> {
  return findUser(request.params.id);
}
