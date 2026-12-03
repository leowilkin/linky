import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { vi } from "vitest";
import app from "../src/index";

export const HOST = "https://go.example.com";

let nextIp = 0;

/** A tiny cookie jar so tests can act as one browser session. */
export class Browser {
  private cookies = new Map<string, string>();

  constructor(private origin = HOST) {}

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (this.cookies.size > 0) {
      headers.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    }
    if (init.method && init.method !== "GET" && !headers.has("origin")) headers.set("origin", this.origin);
    // A fresh address per request keeps the suite clear of the per-IP rate limits.
    if (!headers.has("cf-connecting-ip")) headers.set("cf-connecting-ip", `192.0.2.${nextIp++ % 250}-${nextIp}`);
    const ctx = createExecutionContext();
    const res = await app.fetch(new Request(this.origin + path, { ...init, headers, redirect: "manual" }), env, ctx);
    await waitOnExecutionContext(ctx);
    for (const cookie of res.headers.getSetCookie()) {
      const [pair = ""] = cookie.split(";");
      const eq = pair.indexOf("=");
      const name = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      if (value === "" || /max-age=0/i.test(cookie)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return res;
  }

  get(path: string) {
    return this.request(path);
  }

  post(path: string, form: Record<string, string> = {}) {
    return this.request(path, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form),
    });
  }

  /** Walks the OAuth flow against a stubbed Authentik. */
  async login(identity: { sub: string; email: string; name?: string }): Promise<Response> {
    const start = await this.post("/auth/authentik");
    const state = new URL(start.headers.get("location") ?? "").searchParams.get("state");
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith("/application/o/token/")) return Response.json({ access_token: "token" });
      if (url.endsWith("/application/o/userinfo/")) return Response.json(identity);
      return new Response("unexpected fetch", { status: 500 });
    });
    try {
      return await this.get(`/auth/authentik/callback?code=abc&state=${state}`);
    } finally {
      fetchMock.mockRestore();
    }
  }
}

export const loggedIn = async (email = "user@example.com", origin = HOST) => {
  const browser = new Browser(origin);
  await browser.login({ sub: `sub-${email}`, email, name: "Test User" });
  return browser;
};
