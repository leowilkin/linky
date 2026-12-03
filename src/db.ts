export interface Link {
  id: number;
  short_name: string;
  url: string;
  params_url: string | null;
  clicks: number;
  authenticated_only: number;
  domain: string | null;
  created_at: string;
  updated_at: string;
}

export interface User {
  id: number;
  email: string | null;
  name: string | null;
  provider: string | null;
  uid: string | null;
}

export const PER_PAGE = 30;

const now = () => new Date().toISOString();

export async function findUser(db: D1Database, id: number): Promise<User | null> {
  return db.prepare("SELECT id, email, name, provider, uid FROM users WHERE id = ?").bind(id).first<User>();
}

/** Finds the user for an OAuth identity, creating it on first login. */
export async function findOrCreateUser(
  db: D1Database,
  auth: { provider: string; uid: string; email: string | null; name: string | null },
): Promise<User> {
  const ts = now();
  await db
    .prepare(
      `INSERT INTO users (provider, uid, email, name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (provider, uid) DO NOTHING`,
    )
    .bind(auth.provider, auth.uid, auth.email, auth.name, ts, ts)
    .run();
  const user = await db
    .prepare("SELECT id, email, name, provider, uid FROM users WHERE provider = ? AND uid = ?")
    .bind(auth.provider, auth.uid)
    .first<User>();
  if (!user) throw new Error("user row missing after upsert");
  return user;
}

export async function allowedDomains(db: D1Database): Promise<string[]> {
  const row = await db
    .prepare("SELECT value FROM settings WHERE key = 'allowed_domains'")
    .first<{ value: string | null }>();
  return (row?.value ?? "")
    .split("\n")
    .map((d) => d.trim())
    .filter((d) => d !== "");
}

export async function setAllowedDomains(db: D1Database, domains: string[]): Promise<void> {
  const ts = now();
  await db
    .prepare(
      `INSERT INTO settings (key, value, created_at, updated_at) VALUES ('allowed_domains', ?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(domains.join("\n"), ts, ts)
    .run();
}

export async function listLinks(
  db: D1Database,
  opts: { search?: string; page: number },
): Promise<{ links: Link[]; total: number }> {
  const where = opts.search ? "WHERE short_name LIKE ?1 OR url LIKE ?1" : "";
  const args = opts.search ? [`%${opts.search}%`] : [];
  const offset = (opts.page - 1) * PER_PAGE;
  const [rows, count] = await db.batch<Link | { n: number }>([
    db
      .prepare(`SELECT * FROM links ${where} ORDER BY clicks DESC, id ASC LIMIT ${PER_PAGE} OFFSET ${offset}`)
      .bind(...args),
    db.prepare(`SELECT COUNT(*) AS n FROM links ${where}`).bind(...args),
  ]);
  const total = (count?.results[0] as { n: number } | undefined)?.n ?? 0;
  return { links: (rows?.results ?? []) as Link[], total };
}

export async function findLink(db: D1Database, id: number): Promise<Link | null> {
  return db.prepare("SELECT * FROM links WHERE id = ?").bind(id).first<Link>();
}

/**
 * Resolves a short name for a request host. A link scoped to host:port wins over
 * one scoped to the bare host, which wins over a global (NULL domain) link.
 */
export async function resolveLink(
  db: D1Database,
  shortName: string,
  hostWithPort: string,
  host: string,
): Promise<Link | null> {
  return db
    .prepare(
      `SELECT * FROM links
       WHERE short_name = ?1 AND (domain = ?2 OR domain = ?3 OR domain IS NULL)
       ORDER BY CASE WHEN domain = ?2 THEN 0 WHEN domain = ?3 THEN 1 ELSE 2 END
       LIMIT 1`,
    )
    .bind(shortName, hostWithPort, host)
    .first<Link>();
}

export async function incrementClicks(db: D1Database, id: number): Promise<void> {
  await db.prepare("UPDATE links SET clicks = clicks + 1 WHERE id = ?").bind(id).run();
}

export async function shortNameTaken(
  db: D1Database,
  shortName: string,
  domain: string | null,
  exceptId?: number,
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 AS x FROM links
       WHERE short_name = ?1 AND COALESCE(domain, '') = COALESCE(?2, '') AND id != ?3 LIMIT 1`,
    )
    .bind(shortName, domain, exceptId ?? -1)
    .first();
  return row !== null;
}

export interface LinkAttrs {
  short_name: string;
  url: string;
  params_url: string | null;
  authenticated_only: boolean;
  domain: string | null;
}

export async function insertLink(db: D1Database, a: LinkAttrs): Promise<number> {
  const ts = now();
  const row = await db
    .prepare(
      `INSERT INTO links (short_name, url, params_url, authenticated_only, domain, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    )
    .bind(a.short_name, a.url, a.params_url, a.authenticated_only ? 1 : 0, a.domain, ts, ts)
    .first<{ id: number }>();
  if (!row) throw new Error("insert returned no row");
  return row.id;
}

export async function updateLink(db: D1Database, id: number, a: LinkAttrs): Promise<void> {
  await db
    .prepare(
      `UPDATE links SET short_name = ?, url = ?, params_url = ?, authenticated_only = ?, domain = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(a.short_name, a.url, a.params_url, a.authenticated_only ? 1 : 0, a.domain, now(), id)
    .run();
}

export async function deleteLink(db: D1Database, id: number): Promise<void> {
  await db.prepare("DELETE FROM links WHERE id = ?").bind(id).run();
}
