import { deleteCookie, getCookie, getSignedCookie, setCookie, setSignedCookie } from "hono/cookie";
import type { Ctx } from "./types";

const SESSION_COOKIE = "_linky_session";
const FLASH_COOKIE = "_linky_flash";
const RETURN_COOKIE = "_linky_return_to";
const SESSION_TTL = 60 * 60 * 24 * 30;


const secure = (c: Ctx) => new URL(c.req.url).protocol === "https:";

const baseOpts = (c: Ctx) => ({ path: "/", httpOnly: true, secure: secure(c), sameSite: "Lax" as const });

export async function getSessionUserId(c: Ctx): Promise<number | null> {
  const raw = await getSignedCookie(c, c.env.SESSION_SECRET, SESSION_COOKIE);
  if (!raw) return null;
  try {
    const { uid, exp } = JSON.parse(raw) as { uid?: unknown; exp?: unknown };
    if (typeof uid !== "number" || typeof exp !== "number" || exp < Date.now() / 1000) return null;
    return uid;
  } catch {
    return null;
  }
}

export async function setSessionUserId(c: Ctx, uid: number): Promise<void> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL;
  await setSignedCookie(c, SESSION_COOKIE, JSON.stringify({ uid, exp }), c.env.SESSION_SECRET, {
    ...baseOpts(c),
    maxAge: SESSION_TTL,
  });
}

export function clearSession(c: Ctx): void {
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

export interface Flash {
  notice?: string;
  alert?: string;
}

export function setFlash(c: Ctx, flash: Flash): void {
  setCookie(c, FLASH_COOKIE, JSON.stringify(flash), { ...baseOpts(c), maxAge: 60 });
}

/** Reads the one-shot flash message and clears it. */
export function takeFlash(c: Ctx): Flash {
  const raw = getCookie(c, FLASH_COOKIE);
  if (!raw) return {};
  deleteCookie(c, FLASH_COOKIE, { path: "/" });
  try {
    const parsed = JSON.parse(raw) as Flash;
    return {
      notice: typeof parsed.notice === "string" ? parsed.notice : undefined,
      alert: typeof parsed.alert === "string" ? parsed.alert : undefined,
    };
  } catch {
    return {};
  }
}

export function rememberReturnTo(c: Ctx, path: string): void {
  setCookie(c, RETURN_COOKIE, path, { ...baseOpts(c), maxAge: 600 });
}

/** Returns where to send the user after login; only ever a same-site path. */
export function takeReturnTo(c: Ctx): string {
  const path = getCookie(c, RETURN_COOKIE);
  deleteCookie(c, RETURN_COOKIE, { path: "/" });
  if (!path || !path.startsWith("/") || path.startsWith("//") || path.includes("\\")) return "/";
  return path;
}

const STATE_COOKIE = "_linky_oauth_state";

export function setOAuthState(c: Ctx, state: string): void {
  setCookie(c, STATE_COOKIE, state, { ...baseOpts(c), maxAge: 600 });
}

export function takeOAuthState(c: Ctx): string | undefined {
  const state = getCookie(c, STATE_COOKIE);
  deleteCookie(c, STATE_COOKIE, { path: "/" });
  return state;
}
