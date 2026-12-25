import { publishStatus } from "./publish";
import { saveStatus } from "./store";

export const ORDER_STATUSES = ["placed"] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];
