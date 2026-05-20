import pg from "pg";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is required.");
  process.exit(1);
}

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

await pool.query(`
  select pg_terminate_backend(pid)
  from pg_stat_activity
  where datname = current_database()
    and pid <> pg_backend_pid()
    and usename = current_user
`);
await pool.query("TRUNCATE purchase_lines, consumption_lines, bounce_events, upload_batches, items, vendors RESTART IDENTITY CASCADE");
for (const table of ["upload_batches", "items", "purchase_lines", "consumption_lines", "bounce_events"]) {
  const result = await pool.query(`select count(*)::int as c from ${table}`);
  console.log(`${table}: ${result.rows[0].c}`);
}
await pool.end();
