import { requireUser } from "../../../lib/auth";
import { getDashboardData } from "../../../lib/analytics";

export const runtime = "nodejs";

export async function GET() {
  const { error } = await requireUser();
  if (error) return error;
  return Response.json(await getDashboardData());
}
