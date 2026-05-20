import { requireOps } from "../../../lib/auth";
import { importRows } from "../../../lib/importers";
import { parseUpload } from "../../../lib/parsers";

export const runtime = "nodejs";

export async function POST(request) {
  const { user, error } = await requireOps();
  if (error) return error;

  const form = await request.formData();
  const file = form.get("file");
  if (!file) {
    return Response.json({ error: "File is required" }, { status: 400 });
  }

  if (file.size > 15 * 1024 * 1024) {
    return Response.json({ error: "File too large. Maximum supported size is 15 MB." }, { status: 400 });
  }

  try {
    const parsed = await parseUpload(file);
    const result = await importRows({
      fileName: file.name,
      fileType: parsed.fileType,
      rows: parsed.rows,
      period: parsed.period,
      userId: user.id
    });

    return Response.json({
      ok: true,
      fileType: parsed.fileType,
      totalRows: parsed.totalRows,
      ...result
    });
  } catch (err) {
    return Response.json({ error: err.message || "Upload failed" }, { status: 400 });
  }
}
