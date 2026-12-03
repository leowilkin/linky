import { allowedDomains, shortNameTaken, type LinkAttrs } from "./db";

export type LinkErrors = Partial<Record<"short_name" | "url" | "params_url" | "domain", string>>;

const SHORT_NAME = /^[a-z0-9][a-z0-9._-]*$/i;

export function addProtocol(url: string): string {
  return /^[a-z]+:\/\//i.test(url) ? url : `https://${url}`;
}

export function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname !== "";
  } catch {
    return false;
  }
}

/** Normalises raw form input the way the Link model did before saving. */
export function normalizeLink(input: {
  short_name?: string;
  url?: string;
  params_url?: string;
  authenticated_only?: boolean;
  domain?: string;
}): LinkAttrs {
  const url = (input.url ?? "").trim();
  const paramsUrl = (input.params_url ?? "").trim();
  const domain = (input.domain ?? "").trim();
  return {
    short_name: (input.short_name ?? "").trim(),
    url: url === "" ? "" : addProtocol(url),
    params_url: paramsUrl === "" ? null : addProtocol(paramsUrl),
    authenticated_only: input.authenticated_only ?? false,
    domain: domain === "" ? null : domain,
  };
}

export async function validateLink(db: D1Database, link: LinkAttrs, exceptId?: number): Promise<LinkErrors> {
  const errors: LinkErrors = {};

  if (link.short_name === "") errors.short_name = "can't be blank";
  else if (!SHORT_NAME.test(link.short_name)) errors.short_name = "is invalid";
  else if (link.short_name.length > 64) errors.short_name = "is too long (maximum is 64 characters)";
  else if (await shortNameTaken(db, link.short_name, link.domain, exceptId))
    errors.short_name = "has already been taken";

  if (link.url === "") errors.url = "can't be blank";
  else if (!isHttpUrl(link.url)) errors.url = "must be http(s) with host";

  if (link.params_url !== null && !isHttpUrl(link.params_url)) errors.params_url = "must be http(s) with host";

  if (link.domain !== null && !(await allowedDomains(db)).includes(link.domain))
    errors.domain = "is not in allowed domains";

  return errors;
}

const ALPHANUMERIC = "abcdefghijklmnopqrstuvwxyz0123456789";

export async function generateRandomShortName(db: D1Database, domain: string | null): Promise<string> {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    // 256 % 36 != 0, so this has a slight bias; fine for a non-secret slug.
    const name = Array.from(bytes, (b) => ALPHANUMERIC[b % ALPHANUMERIC.length]).join("");
    if (!(await shortNameTaken(db, name, domain))) return name;
  }
}

export function errorMessages(errors: LinkErrors): string[] {
  const labels: Record<keyof LinkErrors, string> = {
    short_name: "Short name",
    url: "Url",
    params_url: "Params url",
    domain: "Domain",
  };
  return (Object.keys(errors) as (keyof LinkErrors)[]).map((k) => `${labels[k]} ${errors[k]}`);
}
