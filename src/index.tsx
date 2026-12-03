import { Hono, type MiddlewareHandler } from "hono";
import { csrf } from "hono/csrf";
import { html } from "hono/html";
import { HTTPException } from "hono/http-exception";
import type { JSX } from "hono/jsx/jsx-runtime";
import { secureHeaders } from "hono/secure-headers";
import { authorizeUrl, fetchIdentity } from "./authentik";
import * as db from "./db";
import { errorMessages, generateRandomShortName, normalizeLink, validateLink } from "./links";
import * as session from "./session";
import type { AppEnv, Ctx } from "./types";
import * as views from "./views";


const app = new Hono<AppEnv>();

// Paths the short-link catch-all must never claim (same list the Rails router used).
const RESERVED_PREFIXES = ["/auth", "/links", "/search", "/login", "/logout", "/settings", "/rails"];

const page = (c: Ctx, body: JSX.Element, status: 200 | 403 | 404 | 422 = 200) =>
  c.html(html`<!DOCTYPE html>${body}`, status);

const pageProps = (c: Ctx, search?: string): views.PageProps => ({
  user: c.get("user"),
  flash: session.takeFlash(c),
  search,
});

const redirectWithFlash = (c: Ctx, to: string, flash: session.Flash) => {
  session.setFlash(c, flash);
  return c.redirect(to, 302);
};

// ---------------------------------------------------------------------------
// Rate limiting (replaces rack-attack)

const clientIp = (c: Ctx) => c.req.header("cf-connecting-ip") ?? "unknown";

const tooManyRequests = (c: Ctx, retryAfter: number) => {
  console.warn(JSON.stringify({ msg: "rate limited", path: c.req.path }));
  c.header("Retry-After", String(retryAfter));
  return c.html(
    "<html><body><h1>Rate Limit Exceeded</h1><p>Too many requests. Please try again later.</p></body></html>",
    429,
  );
};

const rateLimit =
  (pick: (env: Env) => RateLimit, retryAfter: number): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    const { success } = await pick(c.env).limit({ key: clientIp(c) });
    if (!success) return tooManyRequests(c, retryAfter);
    await next();
  };

const limitGeneral = rateLimit((env) => env.RL_GENERAL, 60);
const limitCreate = rateLimit((env) => env.RL_CREATE, 60);
const limitRedirect = rateLimit((env) => env.RL_REDIRECT, 60);
const limitLogin = rateLimit((env) => env.RL_LOGIN, 10);

// ---------------------------------------------------------------------------
// Global middleware

// hono's default Referrer-Policy (no-referrer) makes browsers send `Origin: null`
// on same-origin form posts, which the CSRF check below would reject.
app.use(secureHeaders({ referrerPolicy: "strict-origin-when-cross-origin" }));
app.use(csrf());
app.use(limitGeneral);

app.use(async (c, next) => {
  const uid = await session.getSessionUserId(c);
  c.set("user", uid === null ? null : await db.findUser(c.env.DB, uid));
  await next();
});

const requireLogin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.get("user")) {
    if (c.req.method === "GET") {
      const url = new URL(c.req.url);
      session.rememberReturnTo(c, url.pathname + url.search);
    }
    return redirectWithFlash(c, "/login", { alert: "Please log in to continue" });
  }
  await next();
};

const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  // Admins are identified by their Authentik subject id, never by email: an
  // email is only what the identity provider reported at first login.
  const admins = c.env.ADMIN_SUBS.split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "");
  const user = c.get("user");
  if (!user || user.provider !== "authentik" || !user.uid || !admins.includes(user.uid)) return c.body(null, 403);
  await next();
};

// ---------------------------------------------------------------------------
// Sessions

app.get("/login", (c) => page(c, <views.Login {...pageProps(c)} />));

app.post("/auth/authentik", limitLogin, (c) => {
  const state = crypto.randomUUID();
  session.setOAuthState(c, state);
  return c.redirect(authorizeUrl(c.env, c.req.url, state), 302);
});

app.get("/auth/authentik/callback", async (c) => {
  const expected = session.takeOAuthState(c);
  const state = c.req.query("state");
  const code = c.req.query("code");
  if (!expected || !state || state !== expected || !code) {
    return redirectWithFlash(c, "/login", { alert: "Authentication failed" });
  }

  const identity = await fetchIdentity(c.env, c.req.url, code);
  if (!identity) return redirectWithFlash(c, "/login", { alert: "Authentication failed" });

  const user = await db.findOrCreateUser(c.env.DB, { provider: "authentik", ...identity });
  await session.setSessionUserId(c, user.id);
  return redirectWithFlash(c, session.takeReturnTo(c), { notice: "Successfully logged in!" });
});

app.get("/auth/failure", (c) => redirectWithFlash(c, "/login", { alert: "Authentication failed" }));

app.on(["POST", "DELETE"], "/logout", (c) => {
  session.clearSession(c);
  return redirectWithFlash(c, "/login", { notice: "Logged out successfully" });
});

// ---------------------------------------------------------------------------
// Links

const linkIndex = async (c: Ctx) => {
  const search = c.req.query("search") || undefined;
  const pageNo = Math.max(1, Number.parseInt(c.req.query("page") ?? "1", 10) || 1);
  const { links, total } = await db.listLinks(c.env.DB, { search, page: pageNo });
  return page(c, <views.LinksIndex {...pageProps(c, search)} links={links} page={pageNo} total={total} />);
};

app.get("/", requireLogin, linkIndex);
app.get("/links", requireLogin, linkIndex);

const newLinkForm = async (c: Ctx, values: Partial<views.LinkFormValues>, errors: string[] = []) =>
  page(
    c,
    <views.LinkForm
      {...pageProps(c)}
      title="New Link"
      action="/links"
      submit="Create Link"
      values={{ short_name: "", url: "", params_url: "", domain: "", authenticated_only: false, ...values }}
      domains={await db.allowedDomains(c.env.DB)}
      errors={errors}
    />,
    errors.length > 0 ? 422 : 200,
  );

app.get("/links/new", requireLogin, (c) =>
  newLinkForm(c, { short_name: c.req.query("short_name") ?? "", url: c.req.query("url") ?? "" }),
);

// /s/<url> opens the form with the URL pre-filled.
app.get("/s/*", requireLogin, (c) => newLinkForm(c, { url: new URL(c.req.url).pathname.replace(/^\/s\//, "") }));

const readLinkForm = async (c: Ctx): Promise<views.LinkFormValues> => {
  const form = await c.req.parseBody();
  const str = (k: string) => (typeof form[k] === "string" ? (form[k] as string) : "");
  return {
    short_name: str("short_name"),
    url: str("url"),
    params_url: str("params_url"),
    domain: str("domain"),
    authenticated_only: str("authenticated_only") === "1",
  };
};

app.post("/links", requireLogin, limitCreate, async (c) => {
  const values = await readLinkForm(c);
  const link = normalizeLink(values);
  const errors = await validateLink(c.env.DB, link);
  if (Object.keys(errors).length > 0) return newLinkForm(c, values, errorMessages(errors));
  const id = await db.insertLink(c.env.DB, link);
  return redirectWithFlash(c, `/links/${id}`, { notice: "Link was successfully created." });
});

const loadLink = async (c: Ctx): Promise<db.Link | null> => {
  const id = c.req.param("id") ?? "";
  return /^\d+$/.test(id) ? db.findLink(c.env.DB, Number(id)) : null;
};

app.get("/links/:id", requireLogin, async (c) => {
  const link = await loadLink(c);
  if (!link) return c.notFound();
  return page(c, <views.LinkShow {...pageProps(c)} link={link} origin={new URL(c.req.url).origin} />);
});

const editLinkForm = async (c: Ctx, link: db.Link, values: views.LinkFormValues, errors: string[] = []) =>
  page(
    c,
    <views.LinkForm
      {...pageProps(c)}
      title="Edit Link"
      action={`/links/${link.id}`}
      submit="Update Link"
      values={values}
      domains={await db.allowedDomains(c.env.DB)}
      errors={errors}
    />,
    errors.length > 0 ? 422 : 200,
  );

app.get("/links/:id/edit", requireLogin, async (c) => {
  const link = await loadLink(c);
  if (!link) return c.notFound();
  return editLinkForm(c, link, {
    short_name: link.short_name,
    url: link.url,
    params_url: link.params_url ?? "",
    domain: link.domain ?? "",
    authenticated_only: link.authenticated_only === 1,
  });
});

app.post("/links/:id", requireLogin, async (c) => {
  const existing = await loadLink(c);
  if (!existing) return c.notFound();
  const values = await readLinkForm(c);
  const link = normalizeLink(values);
  const errors = await validateLink(c.env.DB, link, existing.id);
  if (Object.keys(errors).length > 0) return editLinkForm(c, existing, values, errorMessages(errors));
  await db.updateLink(c.env.DB, existing.id, link);
  return redirectWithFlash(c, `/links/${existing.id}`, { notice: "Link was successfully updated." });
});

app.post("/links/:id/delete", requireLogin, async (c) => {
  const link = await loadLink(c);
  if (!link) return c.notFound();
  await db.deleteLink(c.env.DB, link.id);
  return redirectWithFlash(c, "/links", { notice: "Link was successfully deleted." });
});

// ---------------------------------------------------------------------------
// Settings

app.get("/settings", requireLogin, requireAdmin, async (c) =>
  page(c, <views.Settings {...pageProps(c)} domains={(await db.allowedDomains(c.env.DB)).join("\n")} />),
);

app.post("/settings", requireLogin, requireAdmin, async (c) => {
  const form = await c.req.parseBody();
  const raw = typeof form.domains === "string" ? form.domains : "";
  const domains = raw
    .split("\n")
    .map((d) => d.trim())
    .filter((d) => d !== "");
  await db.setAllowedDomains(c.env.DB, domains);
  return redirectWithFlash(c, "/settings", { notice: "Settings updated successfully." });
});

// ---------------------------------------------------------------------------
// Quick create + redirects

app.post("/quick_create", limitCreate, async (c) => {
  if (!c.get("user")) return redirectWithFlash(c, "/login", { alert: "Please log in to create quick links" });

  const form = await c.req.parseBody();
  const url = typeof form.url === "string" ? form.url : "";
  if (url === "") return redirectWithFlash(c, "/", { alert: "No URL provided" });

  // Quick links are scoped to the host they were created on, which therefore has
  // to be listed under Settings -> Allowed Domains.
  const host = new URL(c.req.url).host;
  const link = normalizeLink({ short_name: await generateRandomShortName(c.env.DB, host), url, domain: host });
  const errors = await validateLink(c.env.DB, link);
  if (Object.keys(errors).length > 0) {
    return redirectWithFlash(c, "/", { alert: `Failed to create quick link: ${errorMessages(errors).join(", ")}` });
  }
  const id = await db.insertLink(c.env.DB, link);
  return redirectWithFlash(c, `/links/${id}`, { notice: `Quick link created: ${host}/${link.short_name}` });
});

const looksLikeUrl = (path: string) => path.includes("://") || /^[a-z0-9.-]+\.[a-z]{2,}/i.test(path);

app.get("*", limitRedirect, async (c) => {
  const url = new URL(c.req.url);
  if (RESERVED_PREFIXES.some((p) => url.pathname.startsWith(p))) return c.notFound();

  const path = url.pathname.replace(/^\//, "");
  const slash = path.indexOf("/");
  const short = slash === -1 ? path : path.slice(0, slash);
  const param = slash === -1 ? "" : path.slice(slash + 1);

  // go.example.com/https://somewhere.com -> offer to create a random short link.
  if (looksLikeUrl(path)) {
    if (!c.get("user")) {
      session.rememberReturnTo(c, url.pathname);
      return redirectWithFlash(c, "/login", { alert: "Please log in to create quick links" });
    }
    return page(c, <views.QuickCreateConfirm {...pageProps(c)} url={path} />);
  }

  const link = await db.resolveLink(c.env.DB, short, url.host, url.hostname);
  if (!link) return page(c, <views.NotFound {...pageProps(c)} short={short} />, 404);

  if (link.authenticated_only && !c.get("user")) {
    session.rememberReturnTo(c, url.pathname);
    return redirectWithFlash(c, "/login", { alert: "Please log in to access this link" });
  }

  c.executionCtx.waitUntil(db.incrementClicks(c.env.DB, link.id));
  const target = param !== "" && link.params_url ? `${link.params_url}${param}` : link.url;
  return c.redirect(target, 302);
});

app.notFound((c) => c.html(html`<!DOCTYPE html>${(<views.ErrorPage title="Not Found" message="The page you were looking for doesn't exist." />)}`, 404));

app.onError((err, c) => {
  if (err instanceof HTTPException) return err.getResponse();
  console.error(JSON.stringify({ msg: "unhandled error", path: c.req.path, error: String(err), stack: (err as Error).stack }));
  return c.html(
    html`<!DOCTYPE html>${(<views.ErrorPage title="Something went wrong" message="We're sorry, but something went wrong." />)}`,
    500,
  );
});

export default app;
