import ExcelJS from "exceljs";
import Papa from "papaparse";
import crypto from "node:crypto";

const requiredColumns = {
  purchase: ["Vendor", "GRN Date", "Item Code", "Item Name", "QTY", "GRN Amt", "ExpireDate"],
  consumption: ["Location", "Item Code", "Item Desc", "Qty", "Return Qty", "MRP", "QOH", "Category"],
  bounce: ["Date", "Hospital No", "Doctor Name", "Location", "OrderDesc", "Qty", "Remarks"]
};

export function detectFileType(headers) {
  const lower = headers.map((h) => h.toLowerCase());
  if (lower.includes("grn no") && lower.includes("vendor")) return "purchase";
  if (lower.includes("item desc") && lower.includes("qoh")) return "consumption";
  if (lower.includes("hospital no") && lower.includes("orderdesc")) return "bounce";
  return null;
}

export function validateHeaders(fileType, headers) {
  const available = new Set(headers.map((h) => h.trim().toLowerCase()));
  return requiredColumns[fileType].filter((col) => !available.has(col.toLowerCase()));
}

export async function parseUpload(file) {
  const name = file.name || "";
  const bytes = Buffer.from(await file.arrayBuffer());
  let rows;

  if (name.toLowerCase().endsWith(".csv")) {
    const parsed = Papa.parse(bytes.toString("utf8"), {
      skipEmptyLines: true
    });
    rows = parsed.data;
  } else if (name.toLowerCase().endsWith(".xlsx") || name.toLowerCase().endsWith(".xls")) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes);
    const sheet = workbook.worksheets[0];
    rows = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const values = [];
      for (let index = 1; index <= row.cellCount; index += 1) {
        values.push(normalizeCellValue(row.getCell(index).value));
      }
      rows.push(values);
    });
  } else {
    throw new Error("Only .xlsx, .xls, and .csv files are supported.");
  }

  const headerIndex = rows.findIndex((row) => {
    const normalized = row.map((cell) => String(cell).trim().toLowerCase());
    return (
      normalized.includes("item code") ||
      normalized.includes("hospital no") ||
      normalized.includes("grn no")
    );
  });

  if (headerIndex === -1) {
    throw new Error("Could not find a valid header row in this file.");
  }

  const headers = rows[headerIndex].map((h) => String(h).trim());
  const fileType = detectFileType(headers);
  if (!fileType) {
    throw new Error("Could not identify this upload. Expected Purchase, Consumption, or Bounce file.");
  }

  const missing = validateHeaders(fileType, headers);
  if (missing.length) {
    throw new Error(`Missing required columns: ${missing.join(", ")}`);
  }

  const objects = rows.slice(headerIndex + 1)
    .map((row) => Object.fromEntries(headers.map((header, idx) => [header, normalizeCell(row[idx])])))
    .filter((row) => Object.values(row).some((value) => value !== ""));

  return {
    fileType,
    totalRows: objects.length,
    period: extractPeriod(rows.slice(0, headerIndex)),
    rows: objects
  };
}

function normalizeCell(value) {
  if (value === null || value === undefined) return "";
  return String(value).replace(/\u00a0/g, " ").trim();
}

function normalizeCellValue(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (value && typeof value === "object") {
    if (value.text) return value.text;
    if (value.result !== undefined) return value.result;
    if (value.richText) return value.richText.map((part) => part.text || "").join("");
  }
  return value ?? "";
}

export function cleanCode(value) {
  return String(value || "").replace(/#/g, "").trim();
}

export function toNumber(value) {
  const n = Number(String(value || "0").replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
}

export function excelDateToIso(value) {
  if (!value) return null;
  if (/^\d+(\.\d+)?$/.test(String(value))) {
    const serial = Number(value);
    const utcDays = Math.floor(serial - 25569);
    const date = new Date(utcDays * 86400 * 1000);
    return date.toISOString().slice(0, 10);
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}

function extractPeriod(titleRows) {
  const text = titleRows.flat().join(" ");
  const match = text.match(/from date\s*:?\s*(\d{2}\/\d{2}\/\d{4}).*?to date\s*:?\s*(\d{2}\/\d{2}\/\d{4})/i);
  if (!match) return { start: null, end: null };
  return {
    start: indianDateToIso(match[1]),
    end: indianDateToIso(match[2])
  };
}

function indianDateToIso(value) {
  const [dd, mm, yyyy] = value.split("/");
  return `${yyyy}-${mm}-${dd}`;
}

export function hashHospitalNo(value) {
  if (!value) return null;
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}
