import crypto from "node:crypto";
import pg from "pg";

const { Pool } = pg;

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 32, "sha256").toString("hex");
  return `${salt}:${hash}`;
}

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is required.");
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

const schema = `
CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('ops','manager')),
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS upload_batches (
  id BIGSERIAL PRIMARY KEY,
  file_name TEXT NOT NULL,
  file_type TEXT NOT NULL CHECK (file_type IN ('purchase','consumption','bounce')),
  period_start DATE,
  period_end DATE,
  uploaded_by BIGINT REFERENCES users(id),
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  total_rows INTEGER NOT NULL DEFAULT 0,
  success_rows INTEGER NOT NULL DEFAULT 0,
  failed_rows INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'completed'
);

CREATE TABLE IF NOT EXISTS items (
  id BIGSERIAL PRIMARY KEY,
  item_code TEXT UNIQUE,
  item_name TEXT NOT NULL,
  category TEXT,
  uom TEXT,
  mrp NUMERIC DEFAULT 0,
  min_stock_level NUMERIC DEFAULT 10,
  reorder_level NUMERIC DEFAULT 30,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS vendors (
  id BIGSERIAL PRIMARY KEY,
  vendor_name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS purchase_lines (
  id BIGSERIAL PRIMARY KEY,
  upload_batch_id BIGINT NOT NULL REFERENCES upload_batches(id),
  vendor_id BIGINT REFERENCES vendors(id),
  grn_no TEXT,
  grn_date DATE,
  grn_location TEXT,
  invoice_no TEXT,
  item_id BIGINT NOT NULL REFERENCES items(id),
  batch_no TEXT,
  expire_date DATE,
  qty NUMERIC DEFAULT 0,
  grn_amount NUMERIC DEFAULT 0,
  tax_rate NUMERIC DEFAULT 0,
  unit_price_before_tax NUMERIC DEFAULT 0,
  mrp NUMERIC DEFAULT 0,
  po_no TEXT
);

CREATE TABLE IF NOT EXISTS consumption_lines (
  id BIGSERIAL PRIMARY KEY,
  upload_batch_id BIGINT NOT NULL REFERENCES upload_batches(id),
  location TEXT,
  item_id BIGINT NOT NULL REFERENCES items(id),
  qty NUMERIC DEFAULT 0,
  return_qty NUMERIC DEFAULT 0,
  mrp NUMERIC DEFAULT 0,
  qoh NUMERIC DEFAULT 0,
  category TEXT,
  period_start DATE,
  period_end DATE
);

CREATE TABLE IF NOT EXISTS bounce_events (
  id BIGSERIAL PRIMARY KEY,
  upload_batch_id BIGINT NOT NULL REFERENCES upload_batches(id),
  bounce_date DATE,
  hospital_no_hash TEXT,
  patient_age TEXT,
  doctor_name TEXT,
  location TEXT,
  order_code TEXT,
  order_desc TEXT,
  qty NUMERIC DEFAULT 0,
  user_name TEXT,
  remarks TEXT
);

CREATE TABLE IF NOT EXISTS prescription_totals (
  id BIGSERIAL PRIMARY KEY,
  period_month TEXT NOT NULL UNIQUE,
  total_prescriptions INTEGER NOT NULL,
  entered_by BIGINT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS thresholds (
  kpi_name TEXT PRIMARY KEY,
  green_limit NUMERIC NOT NULL,
  yellow_limit NUMERIC NOT NULL,
  red_limit NUMERIC NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('lower','higher')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_purchase_lines_item_id ON purchase_lines(item_id);
CREATE INDEX IF NOT EXISTS idx_purchase_lines_grn_date ON purchase_lines(grn_date);
CREATE INDEX IF NOT EXISTS idx_consumption_lines_item_id ON consumption_lines(item_id);
CREATE INDEX IF NOT EXISTS idx_consumption_lines_period ON consumption_lines(period_start);
CREATE INDEX IF NOT EXISTS idx_bounce_events_date ON bounce_events(bounce_date);
`;

const client = await pool.connect();
try {
  await client.query("BEGIN");
  await client.query(schema);
  await client.query(`
    INSERT INTO users (full_name, email, role, password_hash)
    VALUES ($1, $2, $3, $4)
    ON CONFLICT (email) DO UPDATE
    SET full_name = EXCLUDED.full_name,
        role = EXCLUDED.role,
        password_hash = EXCLUDED.password_hash
  `, ["Pharmacy Ops User", "ops@hospital.test", "ops", hashPassword("ops123")]);
  await client.query(`
    INSERT INTO users (full_name, email, role, password_hash)
    VALUES ($1, $2, $3, $4)
    ON CONFLICT (email) DO UPDATE
    SET full_name = EXCLUDED.full_name,
        role = EXCLUDED.role,
        password_hash = EXCLUDED.password_hash
  `, ["Hospital Manager", "manager@hospital.test", "manager", hashPassword("manager123")]);
  await client.query(`
    INSERT INTO thresholds (kpi_name, green_limit, yellow_limit, red_limit, direction)
    VALUES
      ('inventory_days', 30, 45, 46, 'lower'),
      ('inventory_turnover', 10, 8, 7.99, 'higher'),
      ('holding_cost', 1500000, 2000000, 2000001, 'lower'),
      ('bounce_rate', 5, 10, 10.01, 'lower')
    ON CONFLICT (kpi_name) DO NOTHING
  `);
  await client.query("COMMIT");
  console.log("Supabase schema and seed data are ready.");
} catch (error) {
  await client.query("ROLLBACK");
  console.error(error);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
