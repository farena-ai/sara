# Schema versions (D1), start-up before and after, 2026-11-29

What changed: 135 schema steps in 133 source files are declared with `defineSchema(name, version, install)`
(`src/db-schema.ts`). A database records each step's version in a `schema_versions` table; at the next start a
step whose version matches is skipped. The install code itself is unchanged (moved, not rewritten), so a 3.57.0
database runs every step once over its existing tables, records the versions, and from then on skips them.

## How it was measured

- Data folder: a 3.57.0 data folder (made by starting 3.57.0 on an empty folder), then 2,000 conversations with
  50,000 messages, 3,000 memories and two rows in every other ordinary table (208 tables); 30 MB.
- Same PC, under the load of other work (nine helpers running), Node 24.20.0, `SARA_TESTING=1`, no models.
- "Listening" is the time from starting `node src/main.ts` to the "Sara is listening" line. The database part
  was counted by a preload that times every `exec()` that starts with CREATE / ALTER / DROP and every
  `PRAGMA table_info` / `sqlite_master` lookup until that line.

## Numbers

| | Starts | Listening (median, range) | CREATE/ALTER statements | Their time | table_info lookups | Their time |
|---|---|---|---|---|---|---|
| 3.57.0 code | 8 | 2,766 ms (2,660 to 3,203) | 180 | 6.8 to 8.1 ms | 116 | 2.9 to 3.8 ms |
| This change, first start (records versions) | 1 | 2,934 ms | 272 | 31.7 ms | 122 | 3.9 ms |
| This change, later starts | 8 | 2,668 ms (2,520 to 2,812) | 58 | 3.1 to 5.0 ms | 49 | 0.8 to 1.3 ms |

Reading them plainly:

- The schema work at start-up went from about 11 ms to about 5 ms. That is real but small: it is under half a
  percent of the time to listening. The change in the listening median (about 100 ms) is within the noise of a
  loaded PC; it should not be read as a gain from this change.
- The first start after the update does the old work once and writes the versions (about 30 ms more, once).
- What still runs at every start: the legal-hold triggers (21 statements, they depend on which protected tables
  exist), the room and scene invalidation triggers (they depend on the `rooms` table, made later), and one
  in-memory chat store made at each start (its steps run each time because the database is new each time).
  Business-profile databases, move-in scratch databases and `src/recovery-scope.ts` were left as they were.
- Most of the 381 tables are not made at start-up at all (their stores open on first use); those steps now skip
  on their first use after a restart in the same way.

## Checks

- `test/db-schema.test.ts`: every step's fingerprint (its schema on an empty database plus its install code)
  must match the one recorded for its version in `test/fixtures/schema-versions.json`, so a schema change without
  a version bump fails (tried: adding one index to `usage` without a bump fails, and the add mode refuses to
  overwrite); every step is idempotent; on a fresh copy of the 3.57.0 databases each step runs once, changes no
  schema object and no row, records its version and is skipped on the next open.
- `test/db-schema-boot.test.ts`: the whole app started twice on the 3.57.0 data folder (`test/fixtures/schema-357`,
  rows in 209 of its 223 tables, a settings.json with non-default values). First start: settings.json byte-identical,
  every row of every table and every schema object kept, only `schema_versions` added. Second start: no step ran.
