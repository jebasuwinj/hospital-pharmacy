import { requireOps, requireUser } from "../../../../lib/auth";
import { getDb, pgAll, pgQuery, usePostgres } from "../../../../lib/db";

export const runtime = "nodejs";

export async function GET() {
  const { error } = await requireUser();
  if (error) return error;
  if (usePostgres) return Response.json({ thresholds: await pgAll("SELECT * FROM thresholds ORDER BY kpi_name") });
  const db = getDb();
  return Response.json({ thresholds: db.prepare("SELECT * FROM thresholds ORDER BY kpi_name").all() });
}

export async function POST(request) {
  const { error } = await requireOps();
  if (error) return error;
  const body = await request.json();
  if (usePostgres) {
    for (const row of body.thresholds || []) {
      await pgQuery(`
        UPDATE thresholds
        SET green_limit = $1, yellow_limit = $2, red_limit = $3, updated_at = CURRENT_TIMESTAMP
        WHERE kpi_name = $4
      `, [Number(row.green_limit), Number(row.yellow_limit), Number(row.red_limit), row.kpi_name]);
    }
    return Response.json({ ok: true, thresholds: await pgAll("SELECT * FROM thresholds ORDER BY kpi_name") });
  }

  const db = getDb();
  const update = db.prepare(`
    UPDATE thresholds
    SET green_limit = ?, yellow_limit = ?, red_limit = ?, updated_at = CURRENT_TIMESTAMP
    WHERE kpi_name = ?
  `);

  for (const row of body.thresholds || []) {
    update.run(Number(row.green_limit), Number(row.yellow_limit), Number(row.red_limit), row.kpi_name);
  }

  return Response.json({ ok: true, thresholds: db.prepare("SELECT * FROM thresholds ORDER BY kpi_name").all() });
}
