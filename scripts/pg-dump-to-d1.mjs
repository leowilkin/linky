// Converts a Postgres data dump of the old Rails database into SQL that D1 accepts.
//
//   pg_dump --data-only --column-inserts \
//     --table=links --table=users --table=settings "$DATABASE_URL" > import/dump.sql
//   node scripts/pg-dump-to-d1.mjs import/dump.sql > import/d1.sql
//   wrangler d1 execute linky --remote --file import/d1.sql
//
// Only INSERTs into the three application tables are kept; ids are preserved so
// existing /links/:id URLs keep working.
import { readFileSync } from "node:fs";

const TABLES = ["users", "settings", "links"];
const [file] = process.argv.slice(2);
if (!file) {
  console.error("usage: node scripts/pg-dump-to-d1.mjs <dump.sql>");
  process.exit(1);
}

const dump = readFileSync(file, "utf8");

// Split into statements, honouring quoted strings (which may contain newlines,
// semicolons and '' escapes) and skipping comment / psql meta-command lines.
const statements = [];
let current = "";
let inString = false;
let lineStart = true;
for (let i = 0; i < dump.length; i++) {
  const ch = dump[i];
  if (!inString && lineStart && (dump.startsWith("--", i) || ch === "\\")) {
    const eol = dump.indexOf("\n", i);
    i = eol === -1 ? dump.length : eol;
    continue;
  }
  lineStart = ch === "\n";
  if (ch === "'") inString = !inString;
  if (ch === ";" && !inString) {
    statements.push(current.trim());
    current = "";
  } else {
    current += ch;
  }
}
if (inString) {
  console.error("dump ended inside a quoted string; refusing to continue");
  process.exit(1);
}

const counts = Object.fromEntries(TABLES.map((t) => [t, 0]));
const out = [];
for (const stmt of statements) {
  const match = /^INSERT INTO (?:public\.)?"?(\w+)"? /.exec(stmt);
  if (!match || !TABLES.includes(match[1])) continue;
  counts[match[1]]++;
  out.push(`${stmt.replace(/^INSERT INTO (?:public\.)?"?(\w+)"? /, "INSERT INTO $1 ")};`);
}

// Users and settings first is not required (no foreign keys) but reads better.
out.sort((a, b) => TABLES.indexOf(/^INSERT INTO (\w+)/.exec(a)[1]) - TABLES.indexOf(/^INSERT INTO (\w+)/.exec(b)[1]));
process.stdout.write(`${out.join("\n")}\n`);
console.error(`converted rows: ${TABLES.map((t) => `${t}=${counts[t]}`).join(" ")}`);
