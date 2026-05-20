import { getDb, getOrCreateItem, getOrCreateItemPg, getOrCreateVendor, getOrCreateVendorPg, getPgPool, usePostgres } from "./db.js";
import { cleanCode, excelDateToIso, hashHospitalNo, toNumber } from "./parsers.js";

export async function importRows({ fileName, fileType, rows, period, userId }) {
  if (usePostgres) {
    return importRowsPg({ fileName, fileType, rows, period, userId });
  }

  const db = getDb();
  const batchResult = db.prepare(`
    INSERT INTO upload_batches
      (file_name, file_type, period_start, period_end, uploaded_by, total_rows, success_rows, failed_rows, status)
    VALUES (?, ?, ?, ?, ?, ?, 0, 0, 'processing')
  `).run(fileName, fileType, period?.start || null, period?.end || null, userId, rows.length);

  const batchId = batchResult.lastInsertRowid;
  let success = 0;
  let failed = 0;

  db.exec("BEGIN");
  try {
    for (const row of rows) {
      try {
        if (fileType === "purchase") importPurchase(batchId, row);
        if (fileType === "consumption") importConsumption(batchId, row, period);
        if (fileType === "bounce") importBounce(batchId, row);
        success += 1;
      } catch {
        failed += 1;
      }
    }

    db.prepare(`
      UPDATE upload_batches
      SET success_rows = ?, failed_rows = ?, status = ?
      WHERE id = ?
    `).run(success, failed, failed ? "completed_with_errors" : "completed", batchId);

    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    db.prepare("UPDATE upload_batches SET status = 'failed', failed_rows = ? WHERE id = ?").run(rows.length, batchId);
    throw err;
  }

  return { batchId, success, failed };
}

async function importRowsPg({ fileName, fileType, rows, period, userId }) {
  const client = await getPgPool().connect();
  let batchId = null;

  try {
    await client.query("SET statement_timeout = 0");
    await client.query("BEGIN");
    const batch = await client.query(`
      INSERT INTO upload_batches
        (file_name, file_type, period_start, period_end, uploaded_by, total_rows, success_rows, failed_rows, status)
      VALUES ($1, $2, $3, $4, $5, $6, 0, 0, 'processing')
      RETURNING id
    `, [fileName, fileType, period?.start || null, period?.end || null, userId, rows.length]);
    batchId = batch.rows[0].id;

    const success = fileType === "purchase"
      ? await importPurchaseBulkPg(client, batchId, rows)
      : fileType === "consumption"
        ? await importConsumptionBulkPg(client, batchId, rows, period)
        : await importBounceBulkPg(client, batchId, rows);
    const failed = rows.length - success;

    await client.query(`
      UPDATE upload_batches
      SET success_rows = $1, failed_rows = $2, status = $3
      WHERE id = $4
    `, [success, failed, failed ? "completed_with_errors" : "completed", batchId]);
    await client.query("COMMIT");
    return { batchId, success, failed };
  } catch (err) {
    await client.query("ROLLBACK");
    if (batchId) {
      await client.query("UPDATE upload_batches SET status = 'failed', failed_rows = $1 WHERE id = $2", [rows.length, batchId]);
    }
    throw err;
  } finally {
    client.release();
  }
}

function chunks(values, size = 250) {
  const result = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}

function uniqueBy(values, keyFn) {
  const map = new Map();
  for (const value of values) {
    const key = keyFn(value);
    if (key && !map.has(key)) map.set(key, value);
  }
  return [...map.values()];
}

async function upsertItemsPg(client, itemInputs) {
  const unique = uniqueBy(itemInputs, (item) => item.item_code || item.item_name);
  for (const part of chunks(unique)) {
    await client.query(`
      INSERT INTO items (item_code, item_name, category, uom, mrp)
      SELECT item_code, item_name, category, uom, mrp
      FROM jsonb_to_recordset($1::jsonb)
        AS x(item_code text, item_name text, category text, uom text, mrp numeric)
      ON CONFLICT (item_code) DO UPDATE
      SET item_name = EXCLUDED.item_name,
          category = COALESCE(EXCLUDED.category, items.category),
          uom = COALESCE(EXCLUDED.uom, items.uom),
          mrp = CASE WHEN EXCLUDED.mrp > 0 THEN EXCLUDED.mrp ELSE items.mrp END
    `, [JSON.stringify(part)]);
  }

  const codes = unique.map((item) => item.item_code).filter(Boolean);
  const names = unique.map((item) => item.item_name).filter(Boolean);
  const found = await client.query(`
    SELECT id, item_code, item_name
    FROM items
    WHERE item_code = ANY($1::text[]) OR item_name = ANY($2::text[])
  `, [codes, names]);

  const map = new Map();
  for (const item of found.rows) {
    if (item.item_code) map.set(item.item_code, item);
    map.set(item.item_name, item);
  }
  return map;
}

async function upsertVendorsPg(client, vendorNames) {
  const unique = [...new Set(vendorNames.filter(Boolean))].map((vendor_name) => ({ vendor_name }));
  for (const part of chunks(unique)) {
    await client.query(`
      INSERT INTO vendors (vendor_name)
      SELECT vendor_name
      FROM jsonb_to_recordset($1::jsonb) AS x(vendor_name text)
      ON CONFLICT (vendor_name) DO NOTHING
    `, [JSON.stringify(part)]);
  }
  const names = unique.map((vendor) => vendor.vendor_name);
  if (!names.length) return new Map();
  const found = await client.query("SELECT id, vendor_name FROM vendors WHERE vendor_name = ANY($1::text[])", [names]);
  return new Map(found.rows.map((vendor) => [vendor.vendor_name, vendor]));
}

async function importPurchaseBulkPg(client, batchId, rows) {
  const itemMap = await upsertItemsPg(client, rows.map((row) => ({
    item_code: cleanCode(row["Item Code"]) || null,
    item_name: row["Item Name"] || "Unknown Item",
    category: row.UOM || null,
    uom: row.UOM || null,
    mrp: toNumber(row.MRP)
  })));
  const vendorMap = await upsertVendorsPg(client, rows.map((row) => row.Vendor));

  const lines = rows.map((row) => {
    const itemKey = cleanCode(row["Item Code"]) || row["Item Name"] || "Unknown Item";
    return {
      upload_batch_id: batchId,
      vendor_id: vendorMap.get(row.Vendor)?.id || null,
      grn_no: row["GRN NO"] || null,
      grn_date: excelDateToIso(row["GRN Date"]),
      grn_location: row["GRN Location"] || null,
      invoice_no: row["Invoice No"] || null,
      item_id: itemMap.get(itemKey)?.id,
      batch_no: row.BatchNo || null,
      expire_date: excelDateToIso(row.ExpireDate),
      qty: toNumber(row.QTY),
      grn_amount: toNumber(row["GRN Amt"]),
      tax_rate: toNumber(row["Tax Rate"]),
      unit_price_before_tax: toNumber(row["Unit Price BF Tax"]),
      mrp: toNumber(row.MRP),
      po_no: row["PO No."] || null
    };
  }).filter((row) => row.item_id);

  for (const part of chunks(lines)) {
    await client.query(`
      INSERT INTO purchase_lines (
        upload_batch_id, vendor_id, grn_no, grn_date, grn_location, invoice_no,
        item_id, batch_no, expire_date, qty, grn_amount, tax_rate, unit_price_before_tax, mrp, po_no
      )
      SELECT upload_batch_id, vendor_id, grn_no, grn_date, grn_location, invoice_no,
             item_id, batch_no, expire_date, qty, grn_amount, tax_rate, unit_price_before_tax, mrp, po_no
      FROM jsonb_to_recordset($1::jsonb) AS x(
        upload_batch_id bigint, vendor_id bigint, grn_no text, grn_date date, grn_location text,
        invoice_no text, item_id bigint, batch_no text, expire_date date, qty numeric,
        grn_amount numeric, tax_rate numeric, unit_price_before_tax numeric, mrp numeric, po_no text
      )
    `, [JSON.stringify(part)]);
  }
  return lines.length;
}

async function importConsumptionBulkPg(client, batchId, rows, period) {
  const itemMap = await upsertItemsPg(client, rows.map((row) => ({
    item_code: cleanCode(row["Item Code"]) || null,
    item_name: row["Item Desc"] || "Unknown Item",
    category: row.Category || null,
    uom: null,
    mrp: toNumber(row.MRP)
  })));

  const lines = rows.map((row) => {
    const itemKey = cleanCode(row["Item Code"]) || row["Item Desc"] || "Unknown Item";
    return {
      upload_batch_id: batchId,
      location: row.Location || null,
      item_id: itemMap.get(itemKey)?.id,
      qty: toNumber(row.Qty),
      return_qty: toNumber(row["Return Qty"]),
      mrp: toNumber(row.MRP),
      qoh: toNumber(row.QOH),
      category: row.Category || null,
      period_start: period?.start || null,
      period_end: period?.end || null
    };
  }).filter((row) => row.item_id);

  for (const part of chunks(lines)) {
    await client.query(`
      INSERT INTO consumption_lines (
        upload_batch_id, location, item_id, qty, return_qty, mrp, qoh, category, period_start, period_end
      )
      SELECT upload_batch_id, location, item_id, qty, return_qty, mrp, qoh, category, period_start, period_end
      FROM jsonb_to_recordset($1::jsonb) AS x(
        upload_batch_id bigint, location text, item_id bigint, qty numeric, return_qty numeric,
        mrp numeric, qoh numeric, category text, period_start date, period_end date
      )
    `, [JSON.stringify(part)]);
  }
  return lines.length;
}

async function importBounceBulkPg(client, batchId, rows) {
  const lines = rows.map((row) => ({
    upload_batch_id: batchId,
    bounce_date: excelDateToIso(row.Date),
    hospital_no_hash: hashHospitalNo(row["Hospital No"]),
    patient_age: row.Age || null,
    doctor_name: row["Doctor Name"] || null,
    location: row.Location || null,
    order_code: row.OrderCode || null,
    order_desc: row.OrderDesc || null,
    qty: toNumber(row.Qty),
    user_name: row.User || null,
    remarks: row.Remarks || null
  }));

  for (const part of chunks(lines)) {
    await client.query(`
      INSERT INTO bounce_events (
        upload_batch_id, bounce_date, hospital_no_hash, patient_age, doctor_name,
        location, order_code, order_desc, qty, user_name, remarks
      )
      SELECT upload_batch_id, bounce_date, hospital_no_hash, patient_age, doctor_name,
             location, order_code, order_desc, qty, user_name, remarks
      FROM jsonb_to_recordset($1::jsonb) AS x(
        upload_batch_id bigint, bounce_date date, hospital_no_hash text, patient_age text,
        doctor_name text, location text, order_code text, order_desc text, qty numeric,
        user_name text, remarks text
      )
    `, [JSON.stringify(part)]);
  }
  return lines.length;
}

function importPurchase(batchId, row) {
  const db = getDb();
  const vendor = getOrCreateVendor(row.Vendor);
  const item = getOrCreateItem({
    itemCode: cleanCode(row["Item Code"]),
    itemName: row["Item Name"],
    category: row.UOM,
    uom: row.UOM,
    mrp: toNumber(row.MRP)
  });

  db.prepare(`
    INSERT INTO purchase_lines (
      upload_batch_id, vendor_id, grn_no, grn_date, grn_location, invoice_no,
      item_id, batch_no, expire_date, qty, grn_amount, tax_rate, unit_price_before_tax, mrp, po_no
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    batchId,
    vendor?.id || null,
    row["GRN NO"] || null,
    excelDateToIso(row["GRN Date"]),
    row["GRN Location"] || null,
    row["Invoice No"] || null,
    item.id,
    row.BatchNo || null,
    excelDateToIso(row.ExpireDate),
    toNumber(row.QTY),
    toNumber(row["GRN Amt"]),
    toNumber(row["Tax Rate"]),
    toNumber(row["Unit Price BF Tax"]),
    toNumber(row.MRP),
    row["PO No."] || null
  );
}

async function importPurchasePg(client, batchId, row) {
  const vendor = await getOrCreateVendorPg(client, row.Vendor);
  const item = await getOrCreateItemPg(client, {
    itemCode: cleanCode(row["Item Code"]),
    itemName: row["Item Name"],
    category: row.UOM,
    uom: row.UOM,
    mrp: toNumber(row.MRP)
  });

  await client.query(`
    INSERT INTO purchase_lines (
      upload_batch_id, vendor_id, grn_no, grn_date, grn_location, invoice_no,
      item_id, batch_no, expire_date, qty, grn_amount, tax_rate, unit_price_before_tax, mrp, po_no
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
  `, [
    batchId,
    vendor?.id || null,
    row["GRN NO"] || null,
    excelDateToIso(row["GRN Date"]),
    row["GRN Location"] || null,
    row["Invoice No"] || null,
    item.id,
    row.BatchNo || null,
    excelDateToIso(row.ExpireDate),
    toNumber(row.QTY),
    toNumber(row["GRN Amt"]),
    toNumber(row["Tax Rate"]),
    toNumber(row["Unit Price BF Tax"]),
    toNumber(row.MRP),
    row["PO No."] || null
  ]);
}

function importConsumption(batchId, row, period) {
  const db = getDb();
  const item = getOrCreateItem({
    itemCode: cleanCode(row["Item Code"]),
    itemName: row["Item Desc"],
    category: row.Category,
    mrp: toNumber(row.MRP)
  });

  db.prepare(`
    INSERT INTO consumption_lines (
      upload_batch_id, location, item_id, qty, return_qty, mrp, qoh, category, period_start, period_end
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    batchId,
    row.Location || null,
    item.id,
    toNumber(row.Qty),
    toNumber(row["Return Qty"]),
    toNumber(row.MRP),
    toNumber(row.QOH),
    row.Category || null,
    period?.start || null,
    period?.end || null
  );
}

async function importConsumptionPg(client, batchId, row, period) {
  const item = await getOrCreateItemPg(client, {
    itemCode: cleanCode(row["Item Code"]),
    itemName: row["Item Desc"],
    category: row.Category,
    mrp: toNumber(row.MRP)
  });

  await client.query(`
    INSERT INTO consumption_lines (
      upload_batch_id, location, item_id, qty, return_qty, mrp, qoh, category, period_start, period_end
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
  `, [
    batchId,
    row.Location || null,
    item.id,
    toNumber(row.Qty),
    toNumber(row["Return Qty"]),
    toNumber(row.MRP),
    toNumber(row.QOH),
    row.Category || null,
    period?.start || null,
    period?.end || null
  ]);
}

function importBounce(batchId, row) {
  const db = getDb();
  db.prepare(`
    INSERT INTO bounce_events (
      upload_batch_id, bounce_date, hospital_no_hash, patient_age, doctor_name,
      location, order_code, order_desc, qty, user_name, remarks
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    batchId,
    excelDateToIso(row.Date),
    hashHospitalNo(row["Hospital No"]),
    row.Age || null,
    row["Doctor Name"] || null,
    row.Location || null,
    row.OrderCode || null,
    row.OrderDesc || null,
    toNumber(row.Qty),
    row.User || null,
    row.Remarks || null
  );
}

async function importBouncePg(client, batchId, row) {
  await client.query(`
    INSERT INTO bounce_events (
      upload_batch_id, bounce_date, hospital_no_hash, patient_age, doctor_name,
      location, order_code, order_desc, qty, user_name, remarks
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
  `, [
    batchId,
    excelDateToIso(row.Date),
    hashHospitalNo(row["Hospital No"]),
    row.Age || null,
    row["Doctor Name"] || null,
    row.Location || null,
    row.OrderCode || null,
    row.OrderDesc || null,
    toNumber(row.Qty),
    row.User || null,
    row.Remarks || null
  ]);
}
