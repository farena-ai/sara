# Databases

Open a project's page, tab **Build**, card **Databases** (owner only; hidden in the Simple view).
Household members and the demo don't see it, and her database tools are left out of their chats.

## Connect

- **Add a database**: a name, the kind (Postgres, MySQL or SQLite) and where it is.
  - SQLite: the file inside the project (like `data/app.db`) or a full path. It is opened read-only.
  - Postgres and MySQL: host, port, database, user and, if wanted, **Encrypted connection** (TLS).
    Best a user that may only read.
- A password goes straight into the project's **Secrets** (the vault) as `DB_<NAME>_PASSWORD`. It is
  never shown again and never sits in a file or in the chat. She sees only the secret's name.
- **Test** connects once and shows the server's version.
- Postgres and MySQL use their own command-line programs (`psql`, `mysql`) on this computer. If one
  is missing, the card says how to install it.

## Read (no OK needed)

- **Run (read-only)**: one statement that only reads, at most 200 rows. Postgres runs in a read-only
  session, MySQL in a read-only transaction, SQLite opens the file read-only. Anything that writes is
  refused here.
- **Schema**: the tables, columns, keys and indexes, and a diagram. **Use as the design** makes them
  the project's data design (Data and API).
- **Explain**: the query plan (never `EXPLAIN ANALYZE`, so nothing runs) with plain advice, such as
  a full scan of a big table and the index that would help. **Write it as a migration** saves that
  index as the next file in `db/migrations`.
- **Slow queries**: the slowest ones from `pg_stat_statements` (Postgres) or `performance_schema`
  (MySQL), when the server keeps them.

## Change (only after your OK)

- **Run a change** takes SQL that writes, or **Migration file** takes a `.sql` file of the project.
- An approval card appears in the project's *Shipping* chat, with Allow and Deny on the page too. It
  shows the SQL. Nothing runs before Allow.
- After Allow it runs in one transaction (Postgres `-1`, SQLite `BEGIN … COMMIT`).

## In chat

- *"What tables does the shop database have?"* (`db_connections` action schema)
- *"How many orders came in today?"* (a read runs on its own)
- *"Why is this query slow?"* (explain, with advice)
- *"Add an index on orders.created_at."* (asks you first, with the SQL on the card)
