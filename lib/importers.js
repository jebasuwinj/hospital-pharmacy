import { getDb, getOrCreateItem, getOrCreateVendor } from "./db";
import { cleanCode, excelDateToIso, hashHospitalNo, toNumber } from "./parsers";

export function importRows({ fileName, fileType, rows, period, userId }) {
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
