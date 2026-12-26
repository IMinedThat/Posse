import type { PoolClient } from "pg";
import { pool, transaction } from "./database.ts";
import { deviceAccess, manageDevices, redeemDevice } from "./device-store.ts";

export const redeem = (code: string, agent?: string) =>
  redeemDevice(pool, code, agent);
export const access = (token: string, conversation: string, c?: PoolClient) =>
  deviceAccess(c ?? pool, token, conversation, !!c);
export const devices = (conversation: string, input: Record<string, unknown>) =>
  transaction((c) => manageDevices(c, conversation, input));
