import { z } from "zod";
import { db, session } from "../../../lib/server";
import { canManage } from "../../../lib/permissions";
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const slot = z
  .tuple([time, time])
  .refine(([start, end]) => start < end)
  .nullable();
const input = z.object({
  revision: z.number().int().nonnegative(),
  hours: z
    .array(slot)
    .length(7)
    .refine((hours) => hours.some(Boolean)),
});
export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin)
    return Response.json({ error: "Invalid origin" }, { status: 403 });
  const s = await session();
  if (!s || !canManage(s.role))
    return Response.json(
      { error: "Manager access required." },
      { status: 403 },
    );
  const raw = await request.text();
  if (raw.length > 1000)
    return Response.json({ error: "Request too large." }, { status: 413 });
  let data;
  try {
    data = input.safeParse(JSON.parse(raw));
  } catch {
    return Response.json({ error: "Invalid schedule." }, { status: 400 });
  }
  if (!data.success)
    return Response.json(
      {
        error:
          "Schedule at least one staffed day and choose a closing time after opening.",
      },
      { status: 400 },
    );
  const { hours, revision } = data.data;
  const r = await db()
    .from("dmcrm_orgs")
    .update({ staffed_hours: hours, staffed_hours_revision: revision + 1 })
    .eq("id", s.org_id)
    .eq("staffed_hours_revision", revision)
    .select("staffed_hours_revision")
    .maybeSingle();
  if (r.error || !r.data)
    return Response.json(
      { error: "Schedule changed or unavailable. Refresh before saving." },
      { status: 409 },
    );
  return Response.json({ revision: r.data.staffed_hours_revision });
}
