import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import pg from "pg";

const dataDir = path.join(process.cwd(), "data");
mkdirSync(dataDir, { recursive: true });

const dbPath = path.join(dataDir, "pharmacy-dashboard.sqlite");
const globalForDb = globalThis;
const { Pool } = pg;

export const usePostgres = Boolean(process.env.DATABASE_URL);

export function getPgPool() {
  if (!globalForDb.pharmacyDashboardPgPool) {
    globalForDb.pharmacyDashboardPgPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false },
      max: 3
    });
  }
  return globalForDb.pharmacyDashboardPgPool;
}

export function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 32, "sha256").toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(":");
  const nextHash = crypto.pbkdf2Sync(password, salt, 100000, 32, "sha256").toString("hex");
  return crypto.timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(nextHash, "hex"));
}

function createDb() {
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL CHECK (role IN ('ops','manager')),
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS upload_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      file_name TEXT NOT NULL,
      file_type TEXT NOT NULL CHECK (file_type IN ('purchase','consumption','bounce')),
      period_start TEXT,
      period_end TEXT,
      uploaded_by INTEGER,
      uploaded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      total_rows INTEGER NOT NULL DEFAULT 0,
      success_rows INTEGER NOT NULL DEFAULT 0,
      failed_rows INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'completed',
      FOREIGN KEY (uploaded_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_code TEXT UNIQUE,
      item_name TEXT NOT NULL,
      category TEXT,
      uom TEXT,
      mrp REAL DEFAULT 0,
      min_stock_level REAL DEFAULT 10,
      reorder_level REAL DEFAULT 30,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS vendors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vendor_name TEXT NOT NULL UNIQUE
    );

    CREATE TABLE IF NOT EXISTS purchase_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      upload_batch_id INTEGER NOT NULL,
      vendor_id INTEGER,
      grn_no TEXT,
      grn_date TEXT,
      grn_location TEXT,
      invoice_no TEXT,
      item_id INTEGER NOT NULL,
      batch_no TEXT,
      expire_date TEXT,
      qty REAL DEFAULT 0,
      grn_amount REAL DEFAULT 0,
      tax_rate REAL DEFAULT 0,
      unit_price_before_tax REAL DEFAULT 0,
      mrp REAL DEFAULT 0,
      po_no TEXT,
      FOREIGN KEY (upload_batch_id) REFERENCES upload_batches(id),
      FOREIGN KEY (vendor_id) REFERENCES vendors(id),
      FOREIGN KEY (item_id) REFERENCES items(id)
    );

    CREATE TABLE IF NOT EXISTS consumption_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      upload_batch_id INTEGER NOT NULL,
      location TEXT,
      item_id INTEGER NOT NULL,
      qty REAL DEFAULT 0,
      return_qty REAL DEFAULT 0,
      mrp REAL DEFAULT 0,
      qoh REAL DEFAULT 0,
      category TEXT,
      period_start TEXT,
      period_end TEXT,
      FOREIGN KEY (upload_batch_id) REFERENCES upload_batches(id),
      FOREIGN KEY (item_id) REFERENCES items(id)
    );

    CREATE TABLE IF NOT EXISTS bounce_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      upload_batch_id INTEGER NOT NULL,
      bounce_date TEXT,
      hospital_no_hash TEXT,
      patient_age TEXT,
      doctor_name TEXT,
      location TEXT,
      order_code TEXT,
      order_desc TEXT,
      qty REAL DEFAULT 0,
      user_name TEXT,
      remarks TEXT,
      FOREIGN KEY (upload_batch_id) REFERENCES upload_batches(id)
    );

    CREATE TABLE IF NOT EXISTS prescription_totals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      period_month TEXT NOT NULL UNIQUE,
      total_prescriptions INTEGER NOT NULL,
      entered_by INTEGER,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (entered_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS thresholds (
      kpi_name TEXT PRIMARY KEY,
      green_limit REAL NOT NULL,
      yellow_limit REAL NOT NULL,
      red_limit REAL NOT NULL,
      direction TEXT NOT NULL CHECK (direction IN ('lower','higher')),
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  seed(db);
  return db;
}

function seed(db) {
  const userCount = db.prepare("SELECT COUNT(*) AS count FROM users").get().count;
  if (!userCount) {
    const insert = db.prepare("INSERT INTO users (full_name, email, role, password_hash) VALUES (?, ?, ?, ?)");
    insert.run("Pharmacy Ops User", "ops@hospital.test", "ops", hashPassword("ops123"));
    insert.run("Hospital Manager", "manager@hospital.test", "manager", hashPassword("manager123"));
  }

  const thresholdCount = db.prepare("SELECT COUNT(*) AS count FROM thresholds").get().count;
  if (!thresholdCount) {
    const insert = db.prepare("INSERT INTO thresholds (kpi_name, green_limit, yellow_limit, red_limit, direction) VALUES (?, ?, ?, ?, ?)");
    insert.run("inventory_days", 30, 45, 46, "lower");
    insert.run("inventory_turnover", 10, 8, 7.99, "higher");
    insert.run("holding_cost", 1500000, 2000000, 2000001, "lower");
    insert.run("bounce_rate", 5, 10, 10.01, "lower");
  }
}

export function getDb() {
  if (!globalForDb.pharmacyDashboardDb) {
    globalForDb.pharmacyDashboardDb = createDb();
  }
  return globalForDb.pharmacyDashboardDb;
}

export function getOrCreateItem({ itemCode, itemName, category, uom, mrp }) {
  const db = getDb();
  const code = itemCode || null;
  const name = itemName || "Unknown Item";
  let item = code
    ? db.prepare("SELECT * FROM items WHERE item_code = ?").get(code)
    : db.prepare("SELECT * FROM items WHERE item_name = ?").get(name);

  if (!item) {
    const result = db.prepare(`
      INSERT INTO items (item_code, item_name, category, uom, mrp)
      VALUES (?, ?, ?, ?, ?)
    `).run(code, name, category || null, uom || null, Number(mrp) || 0);
    item = db.prepare("SELECT * FROM items WHERE id = ?").get(result.lastInsertRowid);
  } else {
    db.prepare(`
      UPDATE items
      SET item_name = COALESCE(NULLIF(?, ''), item_name),
          category = COALESCE(NULLIF(?, ''), category),
          uom = COALESCE(NULLIF(?, ''), uom),
          mrp = CASE WHEN ? > 0 THEN ? ELSE mrp END
      WHERE id = ?
    `).run(name, category || "", uom || "", Number(mrp) || 0, Number(mrp) || 0, item.id);
  }

  return item;
}

export function getOrCreateVendor(vendorName) {
  if (!vendorName) return null;
  const db = getDb();
  const existing = db.prepare("SELECT * FROM vendors WHERE vendor_name = ?").get(vendorName);
  if (existing) return existing;
  const result = db.prepare("INSERT INTO vendors (vendor_name) VALUES (?)").run(vendorName);
  return db.prepare("SELECT * FROM vendors WHERE id = ?").get(result.lastInsertRowid);
}

export async function pgQuery(text, params = []) {
  const result = await getPgPool().query(text, params);
  return result;
}

export async function pgGet(text, params = []) {
  const result = await pgQuery(text, params);
  return result.rows[0] || null;
}

export async function pgAll(text, params = []) {
  const result = await pgQuery(text, params);
  return result.rows;
}

export async function getOrCreateItemPg(client, { itemCode, itemName, category, uom, mrp }) {
  const code = itemCode || null;
  const name = itemName || "Unknown Item";
  const existing = code
    ? await client.query("SELECT * FROM items WHERE item_code = $1", [code])
    : await client.query("SELECT * FROM items WHERE item_name = $1", [name]);

  if (!existing.rows[0]) {
    const inserted = await client.query(`
      INSERT INTO items (item_code, item_name, category, uom, mrp)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING *
    `, [code, name, category || null, uom || null, Number(mrp) || 0]);
    return inserted.rows[0];
  }

  const updated = await client.query(`
    UPDATE items
    SET item_name = COALESCE(NULLIF($1, ''), item_name),
        category = COALESCE(NULLIF($2, ''), category),
        uom = COALESCE(NULLIF($3, ''), uom),
        mrp = CASE WHEN $4 > 0 THEN $4 ELSE mrp END
    WHERE id = $5
    RETURNING *
  `, [name, category || "", uom || "", Number(mrp) || 0, existing.rows[0].id]);
  return updated.rows[0];
}

export async function getOrCreateVendorPg(client, vendorName) {
  if (!vendorName) return null;
  const existing = await client.query("SELECT * FROM vendors WHERE vendor_name = $1", [vendorName]);
  if (existing.rows[0]) return existing.rows[0];
  const inserted = await client.query("INSERT INTO vendors (vendor_name) VALUES ($1) RETURNING *", [vendorName]);
  return inserted.rows[0];
}
