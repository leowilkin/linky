import type { Context } from "hono";
import type { User } from "./db";

export type AppEnv = { Bindings: Env; Variables: { user: User | null } };
export type Ctx = Context<AppEnv>;
