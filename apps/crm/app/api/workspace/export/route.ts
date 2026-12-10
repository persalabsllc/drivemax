import { db, session, workspace } from "../../../../lib/server";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  const fail = (status: number) =>
    Response.json({ error: "Export unavailable." }, { status });
  if (request.headers.get("origin") !== new URL(request.url).origin)
    return fail(403);
  try {
    const staff = await session();
    if (!staff) return fail(401);
    if (staff.role !== "owner") return fail(403);
    const records = await workspace(staff);
    const { error } = await db().from("dmcrm_audit").insert({
      org_id: staff.org_id,
      actor: staff.user_id,
      action: "export_workspace",
    });
    if (error) return fail(503);
    return Response.json(records, {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Disposition": "attachment; filename=drive-max-workspace.json",
      },
    });
  } catch {
    return fail(503);
  }
}
