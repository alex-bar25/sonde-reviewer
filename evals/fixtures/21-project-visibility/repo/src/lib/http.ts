import { createRouter } from "./router";

export interface User {
  readonly id: string;
  readonly email: string;
}

export interface HandlerContext {
  readonly user: User;
  readonly params: Readonly<Record<string, string>>;
  readonly body: Readonly<Record<string, string>>;
}

export const router = createRouter<HandlerContext>();
