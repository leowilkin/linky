Linky
---

Linky is your friendly internal URL shortener service.

This app is super simple to get up and running and makes managing intranet short links super simple!

# What's different on this fork?

leowilkin/linky is a fork of [parabuzzle/linky](https://github.com/parabuzzle/linky). This fork adds support for SSO (I'm using Authentik) through OmniAuth, multiple custom domain names, and private SSO-required links.

Instead of an intranet app, this fork is designed to be used as a general purpose URL shortener for any organization or person!

# Why Linky?

While I was searching for an open source version of the kinds of intranet URL shorteners that I was used to using at companies around Silicon Valley, I found that there are a ton of URL shorteners out there but all of them are either over complicated or just a "proof of concept". Linky was built to serve as a simple, yet useful, URL shortener for use internally in company based on what I've observed as useful inside large organizations.

![/dashboard.jpg](/dashboard.jpg)

![/param_passing.jpg](/param_passing.jpg)

# Installation

Linky runs as a [Cloudflare Worker](https://developers.cloudflare.com/workers/) with a
[D1](https://developers.cloudflare.com/d1/) database. Short links are resolved at the edge; there is
no server or container to look after.

## Requirements

  * Node.js 22 or newer
  * A Cloudflare account
  * An Authentik OAuth2 provider. Add `https://<your-domain>/auth/authentik/callback` as a redirect
    URI for every domain you serve Linky on.

## Local development

```bash
npm install
cp .dev.vars.example .dev.vars   # then edit the values
npm run db:migrate:local
npm run dev
```

`npm test` runs the test suite inside the Workers runtime, and `npm run typecheck` type-checks it.

## Deploying

```bash
# 1. Create the database and copy the printed database_id into wrangler.jsonc
npx wrangler d1 create linky

# 2. Create the tables
npm run db:migrate:remote

# 3. Set each secret (you will be prompted for the value)
npx wrangler secret put SESSION_SECRET
npx wrangler secret put AUTHENTIK_URL
npx wrangler secret put AUTHENTIK_CLIENT_ID
npx wrangler secret put AUTHENTIK_CLIENT_SECRET
npx wrangler secret put ADMIN_SUBS

# 4. Deploy
npm run deploy
```

Then attach your domains to the Worker, either in the dashboard (Workers → linky → Settings →
Domains & Routes) or with a `routes` entry in `wrangler.jsonc`:

```jsonc
"routes": [{ "pattern": "go.example.com", "custom_domain": true }]
```

### Secrets

  * `SESSION_SECRET` - Signs the session cookie (generate with `openssl rand -hex 64`)
  * `AUTHENTIK_URL` - Your Authentik instance URL
  * `AUTHENTIK_CLIENT_ID` - OAuth client ID from Authentik
  * `AUTHENTIK_CLIENT_SECRET` - OAuth client secret from Authentik
  * `ADMIN_SUBS` - Comma-separated list of Authentik user ids (the OAuth `sub` claim) allowed to open
    `/settings`. After someone has logged in once, their id is the `uid` column of the `users` table:
    `npx wrangler d1 execute linky --remote --command "SELECT uid FROM users WHERE email = '...'"`

### Rate limits

Requests are rate limited per IP address with the Workers Rate Limiting binding; the limits live
under `ratelimits` in `wrangler.jsonc`.

## Importing from the Rails version

Earlier versions of this fork were a Rails app backed by Postgres. To bring that data across:

```bash
mkdir -p import
pg_dump --data-only --column-inserts \
  --table=links --table=users --table=settings "$DATABASE_URL" > import/dump.sql
node scripts/pg-dump-to-d1.mjs import/dump.sql > import/d1.sql
npx wrangler d1 execute linky --remote --file import/d1.sql
```

Link ids are preserved. Everyone will need to log in again, because sessions are signed with a new
secret.

# Features

## Multi-Domain Support

Linky supports scoping short links to specific domains, allowing you to serve different links based on the domain being accessed. You can configure allowed domains via the Settings page (`/settings`) without touching code.

- **Domain-scoped links**: Create links that only work on specific domains
- **Global links**: Leave the domain field blank to create links that work on all domains
- **Priority**: Domain-specific links take priority over global ones

## Quick Link Creation

Two convenient ways to create short links on the fly:

### Auto-Generate Random Short Link

Prepend your configured domain to any URL and confirm to create a random 6-character short link:

```
go.wilkin.xyz/https://google.com
→ Creates and redirects to: go.wilkin.xyz/a3k9d2
```

Works with any URL format:
- Full URLs: `go.wilkin.xyz/https://github.com/user/repo`
- Domain only: `go.wilkin.xyz/example.com`

### Manual Creation Form

Prefix any URL with `/s/` to open the link creation form with the URL pre-filled:

```
go.wilkin.xyz/s/https://google.com
→ Opens form with URL already filled in
```

This lets you customize the short name, add param passing, set domain scope, or require authentication before saving.

## Params Passing

Params passing allows you to create fancier URL's by allowing you to specify a special redirect url when something is given after the initial short url.

As an example, let's say we have a short url known as `twsearch` that points to `http://www.twitter.com/search`... ok but then I've got to input my search when I get to the page... what if I could do `http://go/twsearch/mysearch` and it just executed the search? Well with params parsing you can! If I put `http://www.twitter.com/search?q=` in the optional params parsing field for the short url, it will split the `twsearch/mysearch` and pass the `mysearch` at the end of the url which would send you to `http://www.twitter.com/search?q=mysearch` automatically!

This feature is really useful for things like jira where you have a project like `myproject` linked with `myjira` which would send you to the dashboard but if you wanted to go directly to a ticket, you could do `/myjira/TKT-123` which would use the ticket url. The possiblities are endless here!
