// Copies the vendored front-end libraries into public/assets so the Worker's
// static asset handler can serve them. Run automatically by wrangler (build.command).
import { cpSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "public", "assets");

const files = [
  ["bootstrap/dist/css/bootstrap.min.css", "css/bootstrap.min.css"],
  ["bootstrap/dist/js/bootstrap.min.js", "js/bootstrap.min.js"],
  ["bootstrap/dist/fonts", "fonts"],
  ["font-awesome/css/font-awesome.min.css", "css/font-awesome.min.css"],
  ["font-awesome/fonts", "fonts"],
  ["jquery/dist/jquery.min.js", "js/jquery.min.js"],
];

for (const [from, to] of files) {
  const dest = join(out, to);
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(join(root, "node_modules", from), dest, { recursive: true });
}
