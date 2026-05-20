import fs from "node:fs/promises";
import path from "node:path";
import { parseUpload } from "../lib/parsers.js";
import { importRows } from "../lib/importers.js";
import { pgGet } from "../lib/db.js";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is required.");
  process.exit(1);
}

const files = process.argv.slice(2);
if (!files.length) {
  console.error("Pass one or more Excel/CSV file paths.");
  process.exit(1);
}

const user = await pgGet("select id from users where email = $1", ["ops@hospital.test"]);
if (!user) {
  console.error("Ops user not found. Run npm run setup:supabase first.");
  process.exit(1);
}

for (const sourcePath of files) {
  const buffer = await fs.readFile(sourcePath);
  const file = new File([buffer], path.basename(sourcePath));
  const parsed = await parseUpload(file);
  const result = await importRows({
    fileName: file.name,
    fileType: parsed.fileType,
    rows: parsed.rows,
    period: parsed.period,
    userId: user.id
  });
  console.log(`${file.name}: ${parsed.fileType}, success=${result.success}, failed=${result.failed}`);
}
