/**
 * CI guard: a pull request's new migrations may drop or rename only tables and columns that the
 * Worker on the base branch no longer uses. Production applies migrations before it deploys the new
 * Worker, so the old Worker runs against the new schema in between (docs/RELEASE.md).
 *
 * A safe removal the check still flags (a table rebuild: create, copy, drop, rename back; or a column
 * name another table in the same file shares) is allowed by a line in the migration that the
 * reviewer checks:  -- migration-drops: allow <table>[.<column>]: <reason>
 *
 *   git fetch --depth=1 origin main
 *   node --experimental-strip-types apps/worker/scripts/check-migration-drops.ts FETCH_HEAD
 */
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { argv, exit } from "node:process";

interface Removal {
  table: string;
  column: string | null;
}

// An optional schema prefix (`main.`), then the name, either of them quoted.
const NAME = String.raw`(?:[\`"\[]?\w+[\`"\]]?\.)?[\`"\[]?(\w+)[\`"\]]?`;
const WAIVER = /^--[ \t]*migration-drops:[ \t]*allow[ \t]+(\w+)(?:\.(\w+))?[ \t]*:[ \t]*\S/gim;
const TABLE_REMOVAL = new RegExp(
  String.raw`\b(?:DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?${NAME}|ALTER\s+TABLE\s+${NAME}\s+RENAME\s+TO\b)`,
  "gi",
);
const COLUMN_REMOVAL = new RegExp(
  String.raw`\bALTER\s+TABLE\s+${NAME}\s+(?:DROP|RENAME)\s+(?:COLUMN\s+)?(?!TO\b)${NAME}`,
  "gi",
);

const key = ({ table, column }: Removal) => `${table}.${column ?? ""}`.toLowerCase();

function waived(sql: string): Set<string> {
  return new Set(
    Array.from(sql.matchAll(WAIVER), (m) => key({ table: m[1] ?? "", column: m[2] ?? null })),
  );
}

function removals(sql: string): Removal[] {
  const code = sql.replace(/--.*$/gm, "");
  return [
    ...Array.from(code.matchAll(TABLE_REMOVAL), (m) => ({
      table: m[1] ?? m[2] ?? "",
      column: null,
    })),
    ...Array.from(code.matchAll(COLUMN_REMOVAL), (m) => ({
      table: m[1] ?? "",
      column: m[2] ?? "",
    })),
  ];
}

assert.deepEqual(removals("DROP TABLE IF EXISTS `personal_spending`; -- DROP TABLE users"), [
  { table: "personal_spending", column: null },
]);
assert.deepEqual(removals("ALTER TABLE offers RENAME TO deals;"), [
  { table: "offers", column: null },
]);
assert.deepEqual(removals('ALTER TABLE "offers" DROP COLUMN is_bogo;'), [
  { table: "offers", column: "is_bogo" },
]);
assert.deepEqual(removals("ALTER TABLE offers RENAME COLUMN title TO name;"), [
  { table: "offers", column: "title" },
]);
assert.deepEqual(removals("CREATE TABLE offers (id TEXT); DROP INDEX offers_end;"), []);
assert.deepEqual(removals('DROP TABLE main.offers; ALTER TABLE main."offers" DROP COLUMN x;'), [
  { table: "offers", column: null },
  { table: "offers", column: "x" },
]);
assert.deepEqual(
  [
    ...waived(
      "-- migration-drops: allow Invites: rebuilt\n-- migration-drops: allow a.b:\nDROP TABLE a;",
    ),
  ],
  ["invites."],
);

const git = (args: string[]): string => {
  try {
    return execFileSync("git", args, { encoding: "utf8" });
  } catch (error) {
    // git grep exits 1 when nothing matches.
    if ((error as { status?: number }).status === 1) return "";
    throw error;
  }
};
const lines = (out: string) => out.split("\n").filter((line) => line !== "");

const base = argv[2];
if (base === undefined) {
  console.error("usage: check-migration-drops.ts <base-ref>");
  exit(2);
}

const added = lines(
  git([
    "diff",
    "--name-only",
    "--no-renames",
    "--diff-filter=A",
    base,
    "HEAD",
    "--",
    "apps/worker/migrations",
  ]),
).filter((path) => path.endsWith(".sql"));

const problems: string[] = [];
for (const path of added) {
  const sql = readFileSync(path, "utf8");
  const allowed = waived(sql);
  for (const removal of removals(sql)) {
    if (allowed.has(key(removal))) continue;
    const { table, column } = removal;
    // SQLite names are case-insensitive.
    const tableFiles = lines(
      git(["grep", "-l", "-i", "-w", "-e", table, base, "--", "apps/worker/src"]),
    ).map((file) => file.slice(base.length + 1));
    // A column counts as used when its name appears in a file that names its table, so a name another
    // table shares fails closed (db/schema.ts names every column); the reviewer-checked waiver covers it.
    const users =
      column === null || tableFiles.length === 0
        ? tableFiles
        : lines(git(["grep", "-l", "-i", "-w", "-e", column, base, "--", ...tableFiles])).map(
            (file) => file.slice(base.length + 1),
          );
    if (users.length > 0) {
      const what = column === null ? `table ${table}` : `column ${table}.${column}`;
      const where = users.join(", ");
      problems.push(`${path} removes ${what}, which the Worker on ${base} still uses (${where}).`);
    }
  }
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  console.error(
    "Production applies migrations before it deploys the Worker, so the running Worker would break.\n" +
      "Stop using it in this pull request and remove it in a follow-up migration, or, for a table\n" +
      "rebuild, add `-- migration-drops: allow <table>[.<column>]: <reason>` (docs/RELEASE.md).",
  );
  exit(1);
}
console.log(
  `Migration removals are safe against ${base} (${String(added.length)} new migrations).`,
);
