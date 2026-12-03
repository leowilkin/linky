import type { Child, FC } from "hono/jsx";
import { PER_PAGE, type Link, type User } from "./db";
import type { Flash } from "./session";

const Icon: FC<{ name: string }> = ({ name }) => <i class={`fa fa-${name}`} aria-hidden="true"></i>;

const truncate = (s: string, length = 30) => (s.length > length ? `${s.slice(0, length - 3)}...` : s);

export interface PageProps {
  user: User | null;
  flash: Flash;
  search?: string;
}

export const Layout: FC<PageProps & { children?: Child }> = ({ user, flash, search, children }) => (
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>Linky</title>
      <link rel="stylesheet" href="/assets/css/bootstrap.min.css" />
      <link rel="stylesheet" href="/assets/css/font-awesome.min.css" />
      <script src="/assets/js/jquery.min.js" defer></script>
      <script src="/assets/js/bootstrap.min.js" defer></script>
      <script src="/linky.js" defer></script>
    </head>
    <body>
      <nav class="navbar navbar-default">
        <div class="container-fluid">
          <div class="navbar-header">
            <button
              type="button"
              class="navbar-toggle collapsed"
              data-toggle="collapse"
              data-target="#linky-navbar"
              aria-expanded="false"
            >
              <span class="sr-only">Toggle navigation</span>
              <span class="icon-bar"></span>
              <span class="icon-bar"></span>
              <span class="icon-bar"></span>
            </button>
            <a class="navbar-brand" href="/">
              <Icon name="external-link-square" /> Linky
            </a>
            {user && (
              <form action="/" method="get" class="navbar-form navbar-left">
                <input type="text" name="search" value={search ?? ""} placeholder="Search" class="form-control" />
              </form>
            )}
          </div>
          <div class="collapse navbar-collapse" id="linky-navbar">
            {user && (
              <>
                <form action="/logout" method="post" class="navbar-form navbar-right">
                  <button type="submit" class="btn btn-link">
                    <Icon name="sign-out" /> Logout
                  </button>
                </form>
                <ul class="nav navbar-nav navbar-right">
                  <li>
                    <a href="/links/new">
                      <Icon name="plus" /> Add Link
                    </a>
                  </li>
                  <li>
                    <a href="/settings">
                      <Icon name="cog" /> Settings
                    </a>
                  </li>
                  <li class="disabled">
                    <a href="#">
                      <Icon name="user" /> {user.name || user.email}
                    </a>
                  </li>
                </ul>
              </>
            )}
          </div>
        </div>
      </nav>
      <div class="container">
        {flash.notice && <div class="alert alert-success">{flash.notice}</div>}
        {flash.alert && <div class="alert alert-danger">{flash.alert}</div>}
        {children}
      </div>
    </body>
  </html>
);

const Pagination: FC<{ page: number; total: number; search?: string }> = ({ page, total, search }) => {
  const pages = Math.ceil(total / PER_PAGE);
  if (pages <= 1) return <></>;
  const href = (p: number) => {
    const q = new URLSearchParams();
    if (search) q.set("search", search);
    if (p > 1) q.set("page", String(p));
    const s = q.toString();
    return s ? `/?${s}` : "/";
  };
  return (
    <ul class="pagination">
      <li class={page <= 1 ? "disabled" : ""}>
        <a href={page <= 1 ? "#" : href(page - 1)}>&larr; Previous</a>
      </li>
      {Array.from({ length: pages }, (_, i) => i + 1).map((p) => (
        <li class={p === page ? "active" : ""}>
          <a href={href(p)}>{p}</a>
        </li>
      ))}
      <li class={page >= pages ? "disabled" : ""}>
        <a href={page >= pages ? "#" : href(page + 1)}>Next &rarr;</a>
      </li>
    </ul>
  );
};

export const LinksIndex: FC<PageProps & { links: Link[]; page: number; total: number }> = (p) => (
  <Layout {...p}>
    <Pagination page={p.page} total={p.total} search={p.search} />
    <table class="table">
      <tr>
        <th>Short Link</th>
        <th>Url</th>
        <th>Visits</th>
      </tr>
      {p.links.map((link) => (
        <tr>
          <td>
            <a href={`/links/${link.id}`}>/{link.short_name}</a>
          </td>
          <td>
            <a href={link.url} title={link.url}>
              {truncate(link.url)}
            </a>
          </td>
          <td>{link.clicks.toLocaleString("en-US")}</td>
        </tr>
      ))}
    </table>
    <Pagination page={p.page} total={p.total} search={p.search} />
  </Layout>
);

export const LinkShow: FC<PageProps & { link: Link; origin: string }> = (p) => {
  const shortUrl = `${p.origin}/${p.link.short_name}`;
  return (
    <Layout {...p}>
      <h3>Info</h3>
      <div class="row">
        <div class="col-md-3">
          <strong>Short Url:</strong>
        </div>
        <div class="col-md-9">
          <a href={shortUrl}>{shortUrl}</a>
        </div>
      </div>
      <div class="row">
        <div class="col-md-3">
          <strong>Redirects to:</strong>
        </div>
        <div class="col-md-9">
          <a href={p.link.url} title={p.link.url}>
            {truncate(p.link.url)}
          </a>
        </div>
      </div>
      <div class="row">
        <div class="col-md-3">
          <strong>When params are passed:</strong>
        </div>
        <div class="col-md-9">
          {p.link.params_url ? <a href={p.link.params_url}>{p.link.params_url}</a> : "(nothing set)"}
        </div>
      </div>
      <div class="row">
        <div class="col-md-3">
          <strong>Domain:</strong>
        </div>
        <div class="col-md-9">{p.link.domain ?? "All domains (global)"}</div>
      </div>
      <div class="row">
        <div class="col-md-3">
          <strong>Visits:</strong>
        </div>
        <div class="col-md-9">{p.link.clicks}</div>
      </div>
      <br />
      <div class="row">
        <form
          action={`/links/${p.link.id}/delete`}
          method="post"
          data-confirm="Are you sure you want to delete this link?"
        >
          <div class="btn-group" role="group">
            <a href={`/links/${p.link.id}/edit`} class="btn btn-default">
              <Icon name="pencil-square-o" /> Edit
            </a>
            <button type="submit" class="btn btn-default">
              <Icon name="trash-o" /> Delete
            </button>
          </div>
        </form>
      </div>
    </Layout>
  );
};

export interface LinkFormValues {
  short_name: string;
  url: string;
  params_url: string;
  domain: string;
  authenticated_only: boolean;
}

export const LinkForm: FC<
  PageProps & { title: string; action: string; submit: string; values: LinkFormValues; domains: string[]; errors: string[] }
> = (p) => (
  <Layout {...p}>
    <h1>{p.title}</h1>
    <form action={p.action} method="post">
      {p.errors.length > 0 && (
        <div class="alert alert-danger">
          Please review the problems below:
          <ul>
            {p.errors.map((e) => (
              <li>{e}</li>
            ))}
          </ul>
        </div>
      )}
      <div class="row">
        <div class="col-md-6">
          <div class="form-group">
            <label for="link_short_name">Short Url</label>
            <input
              class="form-control"
              type="text"
              id="link_short_name"
              name="short_name"
              value={p.values.short_name}
              placeholder="google"
              required
            />
          </div>
          <div class="form-group">
            <label for="link_url">Url to direct to</label>
            <input
              class="form-control"
              type="text"
              id="link_url"
              name="url"
              value={p.values.url}
              placeholder="http://www.google.com"
              required
            />
          </div>
          <div class="form-group">
            <label for="link_params_url">Url to use when params are passed</label>
            <input
              class="form-control"
              type="text"
              id="link_params_url"
              name="params_url"
              value={p.values.params_url}
              placeholder="http://www.google.com/?q="
            />
          </div>
          <div class="form-group">
            <label for="link_domain">Domain</label>
            <select class="form-control" id="link_domain" name="domain">
              <option value="">All domains (global)</option>
              {p.domains.map((d) => (
                <option value={d} selected={d === p.values.domain}>
                  {d}
                </option>
              ))}
            </select>
          </div>
          <div class="checkbox">
            <label>
              <input type="checkbox" name="authenticated_only" value="1" checked={p.values.authenticated_only} /> Require
              authentication to access this link
            </label>
          </div>
          <button type="submit" class="btn btn-default">
            {p.submit}
          </button>{" "}
          <a href="/" class="btn btn-default">
            Cancel
          </a>
        </div>
      </div>
    </form>
  </Layout>
);

export const Login: FC<PageProps> = (p) => (
  <Layout {...p}>
    <div class="row">
      <div class="col-md-6 col-md-offset-3">
        <h2>Login</h2>
        <p>Please log in to continue</p>
        <form action="/auth/authentik" method="post">
          <button type="submit" class="btn btn-primary">
            Login with Authentik
          </button>
        </form>
      </div>
    </div>
  </Layout>
);

export const Settings: FC<PageProps & { domains: string }> = (p) => (
  <Layout {...p}>
    <h1>Settings</h1>
    <form action="/settings" method="post">
      <div class="form-group">
        <label for="domains">Allowed Domains (one per line)</label>
        <textarea
          class="form-control"
          id="domains"
          name="domains"
          rows={10}
          placeholder={"example.com\nshort.example.com\nlinks.example.com"}
        >
          {p.domains}
        </textarea>
        <small class="form-text text-muted">Enter one domain per line. Links can be scoped to these domains.</small>
      </div>
      <button type="submit" class="btn btn-primary">
        Save Settings
      </button>{" "}
      <a href="/links" class="btn btn-default">
        Back to Links
      </a>
    </form>
  </Layout>
);

export const NotFound: FC<PageProps & { short: string }> = (p) => (
  <Layout {...p}>
    <div class="row">
      <div class="col-md-12">
        <h1>Not Found</h1>
      </div>
    </div>
    <div class="row">
      <div class="col-md-12">The short link "{p.short}" doesn't seem to exist.</div>
    </div>
    {p.user && (
      <div class="row">
        <div class="col-md-12">
          <a href={`/links/new?short_name=${encodeURIComponent(p.short)}`}>Click Here</a> to create it
        </div>
      </div>
    )}
  </Layout>
);

export const QuickCreateConfirm: FC<PageProps & { url: string }> = (p) => (
  <Layout {...p}>
    <div class="row">
      <div class="col-md-8 col-md-offset-2">
        <h1>Create Quick Link</h1>
        <div class="panel panel-default">
          <div class="panel-body">
            <p>Create a random short link for this URL?</p>
            <p class="text-info">
              <strong>{p.url}</strong>
            </p>
            <form action="/quick_create" method="post">
              <input type="hidden" name="url" value={p.url} />
              <button type="submit" class="btn btn-primary btn-lg">
                Create Short Link
              </button>{" "}
              <a href="/" class="btn btn-default btn-lg">
                Cancel
              </a>
            </form>
          </div>
        </div>
        <p class="text-muted">
          <small>
            Or use <a href={`/s/${p.url}`}>/s/{p.url}</a> to customize the short name, add param passing, or set other
            options.
          </small>
        </p>
      </div>
    </div>
  </Layout>
);

export const ErrorPage: FC<{ title: string; message: string }> = ({ title, message }) => (
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <title>{title}</title>
    </head>
    <body>
      <h1>{title}</h1>
      <p>{message}</p>
    </body>
  </html>
);
