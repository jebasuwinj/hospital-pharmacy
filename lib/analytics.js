import { getDb, pgAll, pgGet, usePostgres } from "./db.js";

function round(value, digits = 2) {
  const n = Number(value) || 0;
  return Number(n.toFixed(digits));
}

function monthKey(dateValue) {
  if (!dateValue) return "Unknown";
  return String(dateValue).slice(0, 7);
}

function monthLabel(month) {
  if (!month || month === "Unknown") return "Unknown";
  const date = new Date(`${month}-01T00:00:00`);
  return date.toLocaleDateString("en-IN", { month: "short", year: "numeric" });
}

function statusFor(kpiName, value, thresholds) {
  const t = thresholds.find((row) => row.kpi_name === kpiName);
  if (!t) return "green";
  if (t.direction === "lower") {
    if (value <= t.green_limit) return "green";
    if (value <= t.yellow_limit) return "yellow";
    return "red";
  }
  if (value >= t.green_limit) return "green";
  if (value >= t.yellow_limit) return "yellow";
  return "red";
}

export async function getDashboardData() {
  if (usePostgres) return getDashboardDataPg();

  const db = getDb();
  const thresholds = db.prepare("SELECT * FROM thresholds").all();

  const totalConsumption = db.prepare("SELECT COALESCE(SUM(qty),0) AS value FROM consumption_lines").get().value;
  const totalQoh = db.prepare("SELECT COALESCE(SUM(qoh),0) AS value FROM consumption_lines").get().value;
  const totalPurchase = db.prepare("SELECT COALESCE(SUM(grn_amount),0) AS value FROM purchase_lines").get().value;
  const stockValue = db.prepare("SELECT COALESCE(SUM(qoh * mrp),0) AS value FROM consumption_lines").get().value;
  const bounceCount = db.prepare("SELECT COUNT(*) AS value FROM bounce_events").get().value;
  const prescriptionTotal = db.prepare("SELECT COALESCE(SUM(total_prescriptions),0) AS value FROM prescription_totals").get().value;

  const avgStock = totalQoh / Math.max(db.prepare("SELECT COUNT(*) AS value FROM consumption_lines").get().value, 1);
  const inventoryDays = totalConsumption > 0 ? (avgStock / totalConsumption) * 31 : 0;
  const inventoryTurnover = avgStock > 0 ? totalConsumption / avgStock : 0;
  const bounceRate = prescriptionTotal > 0 ? (bounceCount / prescriptionTotal) * 100 : 0;

  const kpis = [
    { key: "inventory_days", label: "Inventory Days", value: round(inventoryDays, 1), suffix: "Days", status: statusFor("inventory_days", inventoryDays, thresholds), hint: "Stock coverage based on QOH and consumption" },
    { key: "inventory_turnover", label: "Inventory Turnover", value: round(inventoryTurnover, 2), suffix: "x", status: statusFor("inventory_turnover", inventoryTurnover, thresholds), hint: "Consumption compared with average stock" },
    { key: "holding_cost", label: "Holding Cost", value: round(totalPurchase / 100000, 2), suffix: "L", status: statusFor("holding_cost", totalPurchase, thresholds), hint: "Total GRN amount from purchases" },
    { key: "bounce_rate", label: "Bounce Rate", value: round(bounceRate, 2), suffix: "%", status: statusFor("bounce_rate", bounceRate, thresholds), hint: prescriptionTotal ? "Bounce rows divided by prescription total" : "Enter total prescriptions to calculate rate" },
    { key: "stock_value", label: "Stock Value", value: round(stockValue / 100000, 2), suffix: "L", status: "green", hint: "QOH multiplied by MRP" }
  ];

  return {
    kpis,
    trend: buildTrend(),
    category: buildCategory(),
    fastMoving: fastMovingItems(),
    alerts: buildAlerts(),
    bounceTrend: bounceTrend(),
    uploads: db.prepare("SELECT * FROM upload_batches ORDER BY uploaded_at DESC LIMIT 10").all(),
    thresholds,
    meta: {
      totalItems: db.prepare("SELECT COUNT(*) AS value FROM items").get().value,
      activeItems: db.prepare("SELECT COUNT(DISTINCT item_id) AS value FROM consumption_lines WHERE qoh > 0").get().value,
      bounceCount,
      prescriptionTotal
    }
  };
}

async function getDashboardDataPg() {
  const thresholds = await pgAll("SELECT * FROM thresholds");
  const totalConsumption = Number((await pgGet("SELECT COALESCE(SUM(qty),0) AS value FROM consumption_lines")).value);
  const totalQoh = Number((await pgGet("SELECT COALESCE(SUM(qoh),0) AS value FROM consumption_lines")).value);
  const totalPurchase = Number((await pgGet("SELECT COALESCE(SUM(grn_amount),0) AS value FROM purchase_lines")).value);
  const stockValue = Number((await pgGet("SELECT COALESCE(SUM(qoh * mrp),0) AS value FROM consumption_lines")).value);
  const bounceCount = Number((await pgGet("SELECT COUNT(*) AS value FROM bounce_events")).value);
  const prescriptionTotal = Number((await pgGet("SELECT COALESCE(SUM(total_prescriptions),0) AS value FROM prescription_totals")).value);
  const consumptionCount = Number((await pgGet("SELECT COUNT(*) AS value FROM consumption_lines")).value);

  const avgStock = totalQoh / Math.max(consumptionCount, 1);
  const inventoryDays = totalConsumption > 0 ? (avgStock / totalConsumption) * 31 : 0;
  const inventoryTurnover = avgStock > 0 ? totalConsumption / avgStock : 0;
  const bounceRate = prescriptionTotal > 0 ? (bounceCount / prescriptionTotal) * 100 : 0;

  return {
    kpis: [
      { key: "inventory_days", label: "Inventory Days", value: round(inventoryDays, 1), suffix: "Days", status: statusFor("inventory_days", inventoryDays, thresholds), hint: "Stock coverage based on QOH and consumption" },
      { key: "inventory_turnover", label: "Inventory Turnover", value: round(inventoryTurnover, 2), suffix: "x", status: statusFor("inventory_turnover", inventoryTurnover, thresholds), hint: "Consumption compared with average stock" },
      { key: "holding_cost", label: "Holding Cost", value: round(totalPurchase / 100000, 2), suffix: "L", status: statusFor("holding_cost", totalPurchase, thresholds), hint: "Total GRN amount from purchases" },
      { key: "bounce_rate", label: "Bounce Rate", value: round(bounceRate, 2), suffix: "%", status: statusFor("bounce_rate", bounceRate, thresholds), hint: prescriptionTotal ? "Bounce rows divided by prescription total" : "Enter total prescriptions to calculate rate" },
      { key: "stock_value", label: "Stock Value", value: round(stockValue / 100000, 2), suffix: "L", status: "green", hint: "QOH multiplied by MRP" }
    ],
    trend: await buildTrendPg(),
    category: await buildCategoryPg(),
    fastMoving: await fastMovingItemsPg(),
    alerts: await buildAlertsPg(),
    bounceTrend: await bounceTrendPg(),
    uploads: await pgAll("SELECT * FROM upload_batches ORDER BY uploaded_at DESC LIMIT 10"),
    thresholds,
    meta: {
      totalItems: Number((await pgGet("SELECT COUNT(*) AS value FROM items")).value),
      activeItems: Number((await pgGet("SELECT COUNT(DISTINCT item_id) AS value FROM consumption_lines WHERE qoh > 0")).value),
      bounceCount,
      prescriptionTotal
    }
  };
}

function buildTrend() {
  const db = getDb();
  const consumption = db.prepare(`
    SELECT COALESCE(substr(period_start,1,7), 'Unknown') AS month,
           SUM(qty) AS consumption,
           AVG(qoh) AS avg_stock,
           SUM(qoh * mrp) AS stock_value
    FROM consumption_lines
    GROUP BY month
  `).all();
  const purchases = db.prepare(`
    SELECT COALESCE(substr(grn_date,1,7), 'Unknown') AS month,
           SUM(grn_amount) AS holding_cost
    FROM purchase_lines
    GROUP BY month
  `).all();
  const bounces = db.prepare(`
    SELECT COALESCE(substr(bounce_date,1,7), 'Unknown') AS month,
           COUNT(*) AS bounce_count
    FROM bounce_events
    GROUP BY month
  `).all();

  const months = Array.from(new Set([
    ...consumption.map((row) => row.month),
    ...purchases.map((row) => row.month),
    ...bounces.map((row) => row.month)
  ])).sort().slice(-6);

  return months.map((month) => {
    const c = consumption.find((row) => row.month === month) || {};
    const p = purchases.find((row) => row.month === month) || {};
    const b = bounces.find((row) => row.month === month) || {};
    const inventoryDays = c.consumption ? ((c.avg_stock || 0) / c.consumption) * 31 : 0;
    const turnover = c.avg_stock ? (c.consumption || 0) / c.avg_stock : 0;
    return {
      month: monthLabel(month),
      inventoryDays: round(inventoryDays, 1),
      turnover: round(turnover, 2),
      holdingCost: round((p.holding_cost || 0) / 100000, 2),
      bounceCount: b.bounce_count || 0
    };
  });
}

async function buildTrendPg() {
  const consumption = await pgAll(`
    SELECT COALESCE(substr(period_start::text,1,7), 'Unknown') AS month,
           SUM(qty) AS consumption,
           AVG(qoh) AS avg_stock,
           SUM(qoh * mrp) AS stock_value
    FROM consumption_lines
    GROUP BY month
  `);
  const purchases = await pgAll(`
    SELECT COALESCE(substr(grn_date::text,1,7), 'Unknown') AS month,
           SUM(grn_amount) AS holding_cost
    FROM purchase_lines
    GROUP BY month
  `);
  const bounces = await pgAll(`
    SELECT COALESCE(substr(bounce_date::text,1,7), 'Unknown') AS month,
           COUNT(*) AS bounce_count
    FROM bounce_events
    GROUP BY month
  `);

  const months = Array.from(new Set([
    ...consumption.map((row) => row.month),
    ...purchases.map((row) => row.month),
    ...bounces.map((row) => row.month)
  ])).sort().slice(-6);

  return months.map((month) => {
    const c = consumption.find((row) => row.month === month) || {};
    const p = purchases.find((row) => row.month === month) || {};
    const b = bounces.find((row) => row.month === month) || {};
    const inventoryDays = Number(c.consumption) ? (Number(c.avg_stock || 0) / Number(c.consumption)) * 31 : 0;
    const turnover = Number(c.avg_stock) ? Number(c.consumption || 0) / Number(c.avg_stock) : 0;
    return {
      month: monthLabel(month),
      inventoryDays: round(inventoryDays, 1),
      turnover: round(turnover, 2),
      holdingCost: round(Number(p.holding_cost || 0) / 100000, 2),
      bounceCount: Number(b.bounce_count || 0)
    };
  });
}

function buildCategory() {
  const db = getDb();
  return db.prepare(`
    SELECT COALESCE(category, 'Others') AS name,
           SUM(qoh * mrp) AS value,
           COUNT(DISTINCT item_id) AS items
    FROM consumption_lines
    GROUP BY COALESCE(category, 'Others')
    HAVING value > 0 OR items > 0
    ORDER BY value DESC
    LIMIT 8
  `).all().map((row) => ({
    ...row,
    value: round(row.value / 100000, 2)
  }));
}

async function buildCategoryPg() {
  const rows = await pgAll(`
    SELECT COALESCE(category, 'Others') AS name,
           SUM(qoh * mrp) AS value,
           COUNT(DISTINCT item_id) AS items
    FROM consumption_lines
    GROUP BY COALESCE(category, 'Others')
    HAVING SUM(qoh * mrp) > 0 OR COUNT(DISTINCT item_id) > 0
    ORDER BY value DESC
    LIMIT 8
  `);
  return rows.map((row) => ({
    ...row,
    value: round(Number(row.value) / 100000, 2)
  }));
}

function fastMovingItems() {
  const db = getDb();
  return db.prepare(`
    SELECT i.item_name AS itemName,
           COALESCE(i.category, c.category, 'Other') AS category,
           SUM(c.qty) AS consumption,
           AVG(c.qoh) AS avgStock
    FROM consumption_lines c
    JOIN items i ON i.id = c.item_id
    GROUP BY i.id
    ORDER BY consumption DESC
    LIMIT 5
  `).all().map((row) => ({
    itemName: row.itemName,
    category: row.category,
    consumption: round(row.consumption, 0),
    turnover: round(row.avgStock ? row.consumption / row.avgStock : row.consumption, 2)
  }));
}

async function fastMovingItemsPg() {
  const rows = await pgAll(`
    SELECT i.item_name AS "itemName",
           COALESCE(i.category, c.category, 'Other') AS category,
           SUM(c.qty) AS consumption,
           AVG(c.qoh) AS "avgStock"
    FROM consumption_lines c
    JOIN items i ON i.id = c.item_id
    GROUP BY i.id, i.item_name, i.category, c.category
    ORDER BY consumption DESC
    LIMIT 5
  `);
  return rows.map((row) => ({
    itemName: row.itemName,
    category: row.category,
    consumption: round(Number(row.consumption), 0),
    turnover: round(Number(row.avgStock) ? Number(row.consumption) / Number(row.avgStock) : Number(row.consumption), 2)
  }));
}

function buildAlerts() {
  const db = getDb();
  const lowStock = db.prepare(`
    SELECT COUNT(*) AS value
    FROM items i
    JOIN consumption_lines c ON c.item_id = i.id
    WHERE c.qoh < i.min_stock_level
  `).get().value;
  const nearExpiry = db.prepare(`
    SELECT COUNT(*) AS value
    FROM purchase_lines
    WHERE expire_date IS NOT NULL
      AND date(expire_date) BETWEEN date('now') AND date('now', '+60 day')
  `).get().value;
  const overstock = db.prepare(`
    SELECT COUNT(*) AS value
    FROM (
      SELECT item_id, AVG(qoh) AS qoh, AVG(qty) AS qty
      FROM consumption_lines
      GROUP BY item_id
      HAVING qoh > qty * 3 AND qoh > 0
    )
  `).get().value;
  const highBounce = db.prepare(`
    SELECT COUNT(*) AS value
    FROM (
      SELECT lower(order_desc), COUNT(*) AS total
      FROM bounce_events
      WHERE order_desc IS NOT NULL AND order_desc <> ''
      GROUP BY lower(order_desc)
      HAVING total >= 3
    )
  `).get().value;

  return [
    { type: "Low Stock Items", count: lowStock, detail: "Items below minimum stock level", severity: "warning" },
    { type: "Near Expiry Items", count: nearExpiry, detail: "Batches expiring within 60 days", severity: "danger" },
    { type: "Overstock Items", count: overstock, detail: "QOH above 3 months consumption", severity: "info" },
    { type: "High Bounce Items", count: highBounce, detail: "Items appearing repeatedly in bounce data", severity: "danger" }
  ];
}

async function buildAlertsPg() {
  const lowStock = Number((await pgGet(`
    SELECT COUNT(*) AS value
    FROM items i
    JOIN consumption_lines c ON c.item_id = i.id
    WHERE c.qoh < i.min_stock_level
  `)).value);
  const nearExpiry = Number((await pgGet(`
    SELECT COUNT(*) AS value
    FROM purchase_lines
    WHERE expire_date IS NOT NULL
      AND expire_date BETWEEN current_date AND current_date + interval '60 day'
  `)).value);
  const overstock = Number((await pgGet(`
    SELECT COUNT(*) AS value
    FROM (
      SELECT item_id, AVG(qoh) AS qoh, AVG(qty) AS qty
      FROM consumption_lines
      GROUP BY item_id
      HAVING AVG(qoh) > AVG(qty) * 3 AND AVG(qoh) > 0
    ) x
  `)).value);
  const highBounce = Number((await pgGet(`
    SELECT COUNT(*) AS value
    FROM (
      SELECT lower(order_desc), COUNT(*) AS total
      FROM bounce_events
      WHERE order_desc IS NOT NULL AND order_desc <> ''
      GROUP BY lower(order_desc)
      HAVING COUNT(*) >= 3
    ) x
  `)).value);

  return [
    { type: "Low Stock Items", count: lowStock, detail: "Items below minimum stock level", severity: "warning" },
    { type: "Near Expiry Items", count: nearExpiry, detail: "Batches expiring within 60 days", severity: "danger" },
    { type: "Overstock Items", count: overstock, detail: "QOH above 3 months consumption", severity: "info" },
    { type: "High Bounce Items", count: highBounce, detail: "Items appearing repeatedly in bounce data", severity: "danger" }
  ];
}

function bounceTrend() {
  const db = getDb();
  return db.prepare(`
    SELECT COALESCE(substr(bounce_date,1,7), 'Unknown') AS month,
           COUNT(*) AS count
    FROM bounce_events
    GROUP BY month
    ORDER BY month
  `).all().slice(-6).map((row) => ({
    month: monthLabel(row.month),
    count: row.count
  }));
}

async function bounceTrendPg() {
  const rows = await pgAll(`
    SELECT COALESCE(substr(bounce_date::text,1,7), 'Unknown') AS month,
           COUNT(*) AS count
    FROM bounce_events
    GROUP BY month
    ORDER BY month
  `);
  return rows.slice(-6).map((row) => ({
    month: monthLabel(row.month),
    count: Number(row.count)
  }));
}

export async function getReportData() {
  if (usePostgres) return getReportDataPg();

  const db = getDb();
  return {
    inventory: db.prepare(`
      SELECT i.item_code, i.item_name, COALESCE(i.category, c.category) AS category,
             SUM(c.qty) AS consumed_qty, AVG(c.qoh) AS avg_qoh, MAX(c.mrp) AS mrp,
             SUM(c.qoh * c.mrp) AS stock_value
      FROM consumption_lines c
      JOIN items i ON i.id = c.item_id
      GROUP BY i.id
      ORDER BY stock_value DESC
      LIMIT 100
    `).all(),
    purchases: db.prepare(`
      SELECT v.vendor_name, i.item_name, SUM(p.qty) AS qty, SUM(p.grn_amount) AS amount
      FROM purchase_lines p
      JOIN items i ON i.id = p.item_id
      LEFT JOIN vendors v ON v.id = p.vendor_id
      GROUP BY v.vendor_name, i.item_name
      ORDER BY amount DESC
      LIMIT 100
    `).all(),
    bounce: db.prepare(`
      SELECT order_desc, remarks, COUNT(*) AS count, SUM(qty) AS qty
      FROM bounce_events
      GROUP BY lower(order_desc), remarks
      ORDER BY count DESC
      LIMIT 100
    `).all()
  };
}

async function getReportDataPg() {
  return {
    inventory: await pgAll(`
      SELECT i.item_code, i.item_name, COALESCE(i.category, c.category) AS category,
             SUM(c.qty) AS consumed_qty, AVG(c.qoh) AS avg_qoh, MAX(c.mrp) AS mrp,
             SUM(c.qoh * c.mrp) AS stock_value
      FROM consumption_lines c
      JOIN items i ON i.id = c.item_id
      GROUP BY i.id, i.item_code, i.item_name, i.category, c.category
      ORDER BY stock_value DESC
      LIMIT 100
    `),
    purchases: await pgAll(`
      SELECT v.vendor_name, i.item_name, SUM(p.qty) AS qty, SUM(p.grn_amount) AS amount
      FROM purchase_lines p
      JOIN items i ON i.id = p.item_id
      LEFT JOIN vendors v ON v.id = p.vendor_id
      GROUP BY v.vendor_name, i.item_name
      ORDER BY amount DESC
      LIMIT 100
    `),
    bounce: await pgAll(`
      SELECT order_desc, remarks, COUNT(*) AS count, SUM(qty) AS qty
      FROM bounce_events
      GROUP BY lower(order_desc), order_desc, remarks
      ORDER BY count DESC
      LIMIT 100
    `)
  };
}
