import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { Browser, HOST, loggedIn } from "./helpers";

const clicks = async (shortName: string) =>
  (await env.DB.prepare("SELECT clicks FROM links WHERE short_name = ?").bind(shortName).first<{ clicks: number }>())
    ?.clicks;

const createLink = async (browser: Browser, form: Record<string, string>) => {
  const res = await browser.post("/links", form);
  expect(res.status).toBe(302);
  return res.headers.get("location") ?? "";
};

describe("authentication", () => {
  it("serves the login page", async () => {
    const res = await new Browser().get("/login");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Login with Authentik");
  });

  it("redirects anonymous visitors to login", async () => {
    for (const path of ["/", "/links", "/links/new", "/links/1", "/settings", "/s/https://example.com"]) {
      const res = await new Browser().get(path);
      expect(res.status, path).toBe(302);
      expect(res.headers.get("location"), path).toBe("/login");
    }
  });

  it("starts the oauth flow with a per-host callback", async () => {
    const res = await new Browser().post("/auth/authentik");
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.origin + location.pathname).toBe("https://authentik.test/application/o/authorize/");
    expect(location.searchParams.get("redirect_uri")).toBe(`${HOST}/auth/authentik/callback`);
    expect(location.searchParams.get("scope")).toBe("openid profile email");
  });

  it("logs in, creating the user once", async () => {
    const browser = new Browser();
    const res = await browser.login({ sub: "abc", email: "user@example.com", name: "Test User" });
    expect(res.headers.get("location")).toBe("/");
    expect((await browser.get("/")).status).toBe(200);

    await new Browser().login({ sub: "abc", email: "changed@example.com" });
    const users = await env.DB.prepare("SELECT email FROM users").all<{ email: string }>();
    expect(users.results).toEqual([{ email: "user@example.com" }]);
  });

  it("rejects a callback with the wrong state", async () => {
    const browser = new Browser();
    await browser.post("/auth/authentik");
    const res = await browser.get("/auth/authentik/callback?code=abc&state=forged");
    expect(res.headers.get("location")).toBe("/login");
    expect((await browser.get("/")).headers.get("location")).toBe("/login");
  });

  it("ignores a tampered session cookie", async () => {
    const res = await new Browser().request("/", { headers: { cookie: "_linky_session=%7B%22uid%22%3A1%7D.bogus" } });
    expect(res.headers.get("location")).toBe("/login");
  });

  it("logs out", async () => {
    const browser = await loggedIn();
    await browser.post("/logout");
    expect((await browser.get("/")).headers.get("location")).toBe("/login");
  });

  it("returns to the page that required login", async () => {
    const browser = new Browser();
    await browser.get("/links/new?short_name=docs");
    const res = await browser.login({ sub: "abc", email: "user@example.com" });
    expect(res.headers.get("location")).toBe("/links/new?short_name=docs");
  });

  it("rejects cross-site form posts", async () => {
    const browser = await loggedIn();
    const res = await browser.request("/links", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://evil.example" },
      body: new URLSearchParams({ short_name: "x", url: "https://example.com" }),
    });
    expect(res.status).toBe(403);
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM links").first<{ n: number }>();
    expect(count?.n).toBe(0);
  });
});

describe("links", () => {
  it("creates, shows, edits and deletes a link", async () => {
    const browser = await loggedIn();
    const location = await createLink(browser, { short_name: "docs", url: "https://example.com/docs" });
    expect(location).toMatch(/^\/links\/\d+$/);

    const show = await (await browser.get(location)).text();
    expect(show).toContain("Link was successfully created.");
    expect(show).toContain(`${HOST}/docs`);

    expect(await (await browser.get("/")).text()).toContain("/docs");

    const update = await browser.post(location, { short_name: "docs2", url: "https://example.com/new" });
    expect(update.status).toBe(302);
    expect((await new Browser().get("/docs2")).headers.get("location")).toBe("https://example.com/new");

    await browser.post(`${location}/delete`);
    expect((await new Browser().get("/docs2")).status).toBe(404);
  });

  it("validates input", async () => {
    const browser = await loggedIn();
    const cases: [Record<string, string>, string][] = [
      [{ short_name: "", url: "https://example.com" }, "Short name can&#39;t be blank"],
      [{ short_name: "bad name", url: "https://example.com" }, "Short name is invalid"],
      [{ short_name: "x".repeat(65), url: "https://example.com" }, "Short name is too long"],
      [{ short_name: "ok", url: "" }, "Url can&#39;t be blank"],
      [{ short_name: "ok", url: "javascript://alert(1)" }, "Url must be http(s) with host"],
      [{ short_name: "ok", url: "https://example.com", params_url: "ftp://x.test/" }, "Params url must be http(s)"],
      [{ short_name: "ok", url: "https://example.com", domain: "nope.example.com" }, "Domain is not in allowed"],
    ];
    for (const [form, message] of cases) {
      const res = await browser.post("/links", form);
      expect(res.status, message).toBe(422);
      expect(await res.text()).toContain(message);
    }
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM links").first<{ n: number }>();
    expect(count?.n).toBe(0);
  });

  it("adds https:// to bare urls", async () => {
    const browser = await loggedIn();
    await createLink(browser, { short_name: "bare", url: "example.com/page" });
    expect((await new Browser().get("/bare")).headers.get("location")).toBe("https://example.com/page");
  });

  it("enforces unique short names per domain", async () => {
    const browser = await loggedIn();
    await env.DB.prepare(
      "INSERT INTO settings (key, value, created_at, updated_at) VALUES ('allowed_domains', 'go.example.com', '', '')",
    ).run();
    await createLink(browser, { short_name: "dup", url: "https://example.com/global" });
    expect((await browser.post("/links", { short_name: "dup", url: "https://example.com/again" })).status).toBe(422);
    await createLink(browser, { short_name: "dup", url: "https://example.com/scoped", domain: "go.example.com" });
  });

  it("searches and paginates", async () => {
    const browser = await loggedIn();
    const stmt = env.DB.prepare(
      "INSERT INTO links (short_name, url, clicks, created_at, updated_at) VALUES (?, ?, ?, '', '')",
    );
    await env.DB.batch(
      Array.from({ length: 35 }, (_, i) => stmt.bind(`link${i}`, `https://example.com/${i}`, 100 - i)),
    );
    const first = await (await browser.get("/")).text();
    expect(first).toContain("/link0<");
    expect(first).not.toContain("/link30<");
    expect(await (await browser.get("/?page=2")).text()).toContain("/link30<");

    const search = await (await browser.get("/?search=link34")).text();
    expect(search).toContain("/link34<");
    expect(search).not.toContain("/link0<");
  });

  it("pre-fills the form from /s/<url>", async () => {
    const browser = await loggedIn();
    const body = await (await browser.get("/s/https://example.com/a/b")).text();
    expect(body).toContain('value="https://example.com/a/b"');
  });

  it("escapes user content", async () => {
    const browser = await loggedIn();
    const body = await (await browser.get("/?search=%22%3E%3Cscript%3Ealert(1)%3C/script%3E")).text();
    expect(body).not.toContain("<script>alert(1)</script>");
  });
});

describe("settings", () => {
  it("is forbidden for non-admins", async () => {
    const browser = await loggedIn("user@example.com");
    expect((await browser.get("/settings")).status).toBe(403);
    expect((await browser.post("/settings", { domains: "x.example.com" })).status).toBe(403);
  });

  it("does not treat a different account with an admin's email as an admin", async () => {
    const admin = await loggedIn("admin@example.com");
    expect((await admin.get("/settings")).status).toBe(200);

    const impostor = new Browser();
    await impostor.login({ sub: "someone-else", email: "admin@example.com" });
    expect((await impostor.get("/settings")).status).toBe(403);
    expect((await impostor.post("/settings", { domains: "x.example.com" })).status).toBe(403);
  });

  it("lets admins manage allowed domains", async () => {
    const browser = await loggedIn("admin@example.com");
    await browser.post("/settings", { domains: "go.example.com\n\n  other.example.com  \n" });
    const body = await (await browser.get("/settings")).text();
    expect(body).toContain("go.example.com\nother.example.com");
  });
});

describe("redirects", () => {
  it("redirects and counts the click", async () => {
    const browser = await loggedIn();
    await createLink(browser, { short_name: "gh", url: "https://github.com" });
    const res = await new Browser().get("/gh");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://github.com");
    expect(await clicks("gh")).toBe(1);
  });

  it("passes params through params_url", async () => {
    const browser = await loggedIn();
    await createLink(browser, {
      short_name: "jira",
      url: "https://jira.example.com",
      params_url: "https://jira.example.com/browse/",
    });
    await createLink(browser, { short_name: "plain", url: "https://example.com" });
    expect((await new Browser().get("/jira/TKT-123")).headers.get("location")).toBe(
      "https://jira.example.com/browse/TKT-123",
    );
    expect((await new Browser().get("/jira")).headers.get("location")).toBe("https://jira.example.com");
    expect((await new Browser().get("/plain/extra")).headers.get("location")).toBe("https://example.com");
  });

  it("prefers a domain-scoped link over a global one", async () => {
    const admin = await loggedIn("admin@example.com");
    await admin.post("/settings", { domains: "go.example.com" });
    await createLink(admin, { short_name: "home", url: "https://example.com/global" });
    await createLink(admin, { short_name: "home", url: "https://example.com/scoped", domain: "go.example.com" });

    expect((await new Browser().get("/home")).headers.get("location")).toBe("https://example.com/scoped");
    expect((await new Browser("https://go.other.test").get("/home")).headers.get("location")).toBe(
      "https://example.com/global",
    );
  });

  it("does not serve a link scoped to another domain", async () => {
    const admin = await loggedIn("admin@example.com");
    await admin.post("/settings", { domains: "go.example.com" });
    await createLink(admin, { short_name: "only", url: "https://example.com", domain: "go.example.com" });
    expect((await new Browser("https://go.other.test").get("/only")).status).toBe(404);
  });

  it("requires login for authenticated-only links, then returns to them", async () => {
    const browser = await loggedIn();
    await createLink(browser, { short_name: "private", url: "https://example.com/secret", authenticated_only: "1" });

    const anon = new Browser();
    const res = await anon.get("/private");
    expect(res.headers.get("location")).toBe("/login");
    expect(await clicks("private")).toBe(0);

    const afterLogin = await anon.login({ sub: "other", email: "other@example.com" });
    expect(afterLogin.headers.get("location")).toBe("/private");
    expect((await anon.get("/private")).headers.get("location")).toBe("https://example.com/secret");
  });

  it("returns 404 for unknown and reserved paths", async () => {
    expect((await new Browser().get("/nope")).status).toBe(404);
    expect((await new Browser().get("/rails/info")).status).toBe(404);
    expect((await new Browser().get("/search")).status).toBe(404);
  });
});

describe("rate limiting", () => {
  it("throttles repeated login attempts from one address", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 8; i++) {
      const res = await new Browser().request("/auth/authentik", {
        method: "POST",
        headers: { "cf-connecting-ip": "203.0.113.9" },
      });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 5)).toEqual([302, 302, 302, 302, 302]);
    expect(statuses).toContain(429);
  });
});

describe("quick create", () => {
  it("asks anonymous visitors to log in", async () => {
    const res = await new Browser().get("/https://example.com/page");
    expect(res.headers.get("location")).toBe("/login");
    expect((await new Browser().post("/quick_create", { url: "https://example.com" })).headers.get("location")).toBe(
      "/login",
    );
  });

  it("confirms, then creates a random short link on the current host", async () => {
    const browser = await loggedIn("admin@example.com");
    await browser.post("/settings", { domains: "go.example.com" });
    const confirm = await (await browser.get("/https://example.com/page")).text();
    expect(confirm).toContain("Create a random short link for this URL?");
    expect(confirm).toContain('value="https://example.com/page"');

    const res = await browser.post("/quick_create", { url: "example.com/page" });
    expect(res.headers.get("location")).toMatch(/^\/links\/\d+$/);
    const link = await env.DB.prepare("SELECT short_name, url, domain FROM links").first<{
      short_name: string;
      url: string;
      domain: string | null;
    }>();
    expect(link?.short_name).toMatch(/^[a-z0-9]{6}$/);
    expect(link?.url).toBe("https://example.com/page");
    expect(link?.domain).toBe("go.example.com");
  });

  it("refuses when the current host is not an allowed domain", async () => {
    const browser = await loggedIn();
    const res = await browser.post("/quick_create", { url: "https://example.com" });
    expect(res.headers.get("location")).toBe("/");
    expect(await (await browser.get("/")).text()).toContain("Domain is not in allowed domains");
  });
});
