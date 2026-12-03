// OAuth2 authorization-code flow against Authentik (replaces the OmniAuth strategy).

const base = (env: Env) => env.AUTHENTIK_URL.replace(/\/+$/, "");

export const callbackUrl = (requestUrl: string) => `${new URL(requestUrl).origin}/auth/authentik/callback`;

export function authorizeUrl(env: Env, requestUrl: string, state: string): string {
  const url = new URL(`${base(env)}/application/o/authorize/`);
  url.searchParams.set("client_id", env.AUTHENTIK_CLIENT_ID);
  url.searchParams.set("redirect_uri", callbackUrl(requestUrl));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid profile email");
  url.searchParams.set("state", state);
  return url.toString();
}

export interface Identity {
  uid: string;
  email: string | null;
  name: string | null;
}

/** Exchanges the authorization code and fetches the user's identity. */
export async function fetchIdentity(env: Env, requestUrl: string, code: string): Promise<Identity | null> {
  const tokenRes = await fetch(`${base(env)}/application/o/token/`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: callbackUrl(requestUrl),
      client_id: env.AUTHENTIK_CLIENT_ID,
      client_secret: env.AUTHENTIK_CLIENT_SECRET,
    }),
  });
  if (!tokenRes.ok) {
    console.error(JSON.stringify({ msg: "authentik token exchange failed", status: tokenRes.status }));
    return null;
  }
  const token = (await tokenRes.json()) as { access_token?: unknown };
  if (typeof token.access_token !== "string") return null;

  const infoRes = await fetch(`${base(env)}/application/o/userinfo/`, {
    headers: { authorization: `Bearer ${token.access_token}`, accept: "application/json" },
  });
  if (!infoRes.ok) {
    console.error(JSON.stringify({ msg: "authentik userinfo failed", status: infoRes.status }));
    return null;
  }
  const info = (await infoRes.json()) as Record<string, unknown>;
  if (typeof info.sub !== "string" || info.sub === "") return null;

  const str = (v: unknown) => (typeof v === "string" && v !== "" ? v : null);
  return { uid: info.sub, email: str(info.email), name: str(info.name) ?? str(info.preferred_username) };
}
