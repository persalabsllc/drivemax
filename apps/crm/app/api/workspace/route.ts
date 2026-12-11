import { recapDateErrors } from "../../../lib/recap-date-sources";
import { dealJacketErrors } from "../../../lib/deal-jacket";
import { canRunCommand } from "../../../lib/permissions";
import { commissionPlanConflict, commissionPlanErrors } from "../../../lib/team";
import { claimErrors } from "../../../lib/protection-claims";
import { pricingErrors } from "../../../lib/protection-pricing";
import { protectionErrors } from "../../../lib/protection";
import { stockErrors } from "../../../lib/stock-workflow";
import { managementErrors } from "../../../lib/service";
import { dispatchReports } from "../../../lib/report-worker";
import { businessErrors } from "../../../lib/business";
import { duplicateError } from "../../../lib/customer-matches";
import { titleErrors } from "../../../lib/title-clerk";
import { customerLinkErrors } from "../../../lib/customer-links";
import { NextRequest, NextResponse, after } from "next/server";
import { dispatchEmail } from "../../../lib/messaging";
import { session, workspace, db } from "../../../lib/server";
import { commandSchema } from "../../../lib/model";
import { protectionDraft } from "../../../lib/protection";
import { refreshGroups, refreshAfterCommand, type RefreshGroup } from "../../../lib/workspace-refresh";
import { readWorkspaceRecords } from "../../../lib/workspace-records";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const json = (value: unknown, status = 200) =>
  NextResponse.json(value, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
export async function GET(req: NextRequest) {
  try {
    const s = await session();
    if (!s) return json({ error: "Sign in to access your dealership." }, 401);
    const scope = req.nextUrl.searchParams.get("scope");
    if (scope) {
      if (!Object.hasOwn(refreshGroups,scope)) return json({error:"Unknown workspace section."},400);
      const records = await readWorkspaceRecords(db(),s,refreshGroups[scope as RefreshGroup]);
      return json({records, identity:[s.org_id,s.user_id,s.staff_id,s.role].join("/")});
    }
    return json(await workspace(s));
  } catch {
    return json(
      { error: "Your workspace could not be loaded. Please try again." },
      503,
    );
  }
}
export async function POST(req: NextRequest) {
  if (req.headers.get("origin") !== new URL(req.url).origin)
    return json({ error: "Invalid request origin." }, 403);
  if (Number(req.headers.get("content-length") || 0) > 200000)
    return json({ error: "Request too large." }, 413);
  try {
    const s = await session();
    if (!s) return json({ error: "Your session ended. Sign in again." }, 401);
    const raw = await req.text();
    if (raw.length > 200000) return json({ error: "Request too large." }, 413);
    let input: unknown;
    try {
      input = JSON.parse(raw);
    } catch {
      return json({ error: "Invalid request." }, 400);
    }
    const parsed = commandSchema.safeParse(input);
    if (!parsed.success)
      return json(
        {
          error:
            parsed.error.issues[0]?.message || "Check the information entered.",
        },
        400,
      );
    const command = parsed.data;
    if (command.type === "mark_sold" || (command.type === "close_opportunity" && command.outcome === "sold" &&
      !command.accepted_quote_id && !command.paper_exception)) {
      return json({ error: "Open the deal jacket and review the agreed proposal or document the signed paper deal before closing." }, 400);
    }
    if (!canRunCommand(s.role, parsed.data))
      return json(
        { error: "Your role does not have access to this action." },
        403,
      );
    if (
      parsed.data.type === "issue_protection" ||
      parsed.data.type === "issue_protection_batch"
    ) {
      const [{ buildProtectionPacketPdf }, { protectionPdfAssets }] =
        await Promise.all([
          import("../../../lib/protection-pdf"),
          import("../../../lib/protection-pdf-server"),
        ]);
      const { logo, fonts } = await protectionPdfAssets();
      try {
        const contracts =
          parsed.data.type === "issue_protection"
            ? [{ id: parsed.data.id, contract: parsed.data.contract }]
            : parsed.data.contracts;
        await buildProtectionPacketPdf(
          contracts.map((c) => ({
            ...protectionDraft(c.contract),
            id: c.id,
          })),
          logo,
          true,
          fonts,
        );
      } catch {
        return json(
          {
            error:
              "Contract details are too long to print. Shorten the holder, vehicle, address or lender fields and preview again.",
          },
          400,
        );
      }
    }
    const requestId = req.headers.get("idempotency-key");
    if (requestId && !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(requestId))
      return json({ error: "Invalid save request." }, 400);
    const { data: id, error } = await db().rpc(requestId ? "dmcrm_command_once" : "dmcrm_command", {
      ...(requestId ? {p_request: requestId} : {}),
      p_org: s.org_id,
      p_actor: s.user_id,
      p_command: parsed.data,
    });
    if (error)
      return json(
        {
          error:
            error.code === "23505" && parsed.data.type === "save_temp_tag"
              ? "This tag number is already recorded"
              : error.code === "23505" && parsed.data.type === "save_staff"
                ? "That email is already on your team."
                : error.code === "23505" &&
                    parsed.data.type === "save_inventory"
                  ? "That VIN or stock number is already in this dealership’s inventory."
                  : error.message === "Select an in-stock vehicle"
                    ? "That vehicle is no longer in stock. Refresh and select another vehicle."
                    : [
                          ...businessErrors,
                          ...dealJacketErrors,
                          ...protectionErrors,
                          ...claimErrors,
                          ...pricingErrors,
                          ...stockErrors,
                          ...commissionPlanErrors,
                          ...managementErrors,
                          duplicateError,
                          "Appraisal changed in another session. Reload before saving.",
                          "Appraisal source cannot be changed",
                          "Closed deal appraisals are read-only",
                          "Only the assigned salesperson or a manager can edit this appraisal",
                          "This trade already has an appraisal. Reload to open it.",
                          "Check the appraisal vehicle and values",
                          "Enter an offer and expected selling price before approval",
                          "Trade details changed. Refresh the appraisal vehicle before approval.",
                          "Approve a linked trade appraisal before applying its ACV",
                          "Opportunity changed. Reload before applying this appraisal.",
                          "This appraisal has already been applied",
                          "You can only change your own appointments",
                          "Only managers can assign appointments to another user",
                          "Appointment changed in another session. Reload before saving.",
                          "This appointment is closed. Schedule another visit instead.",
                          "An arrived appointment cannot be rescheduled. Schedule another visit instead.",
                          "Invalid appointment status change",
                          "Manager access required",
                          "This alert is no longer available. Refresh the attention feed.",
                          "This vehicle was deleted. Refresh and select another vehicle.",
                          "This trade was deleted. Refresh the trade list.",
                          "Enter a reason for deleting this vehicle",
                          "Delete this vehicle from Trade-ins to also remove its intake record.",
                          "A completed wholesale sale cannot be deleted.",
                          "Vehicle changed in another session. Reload before deleting.",
                          "This vehicle is attached to an active or sold deal. Resolve that deal before deleting.",
                          "Enter an unwind reason",
                          "This trade is already in intake. Review its existing disposition first.",
                          "Only a currently sold deal can be unwound",
                          "This trade was sold wholesale. Resolve its disposition before unwinding.",
                          "This trade is attached to another opportunity. Resolve that deal before unwinding.",
                          "This inventory vehicle belongs to another sold deal",
                          "Unwound accounting is retained read-only",
                          "Accounting changed in another session. Reload before saving.",
                          "Previously paid commissions must be retained",
                          "Select a dealership team member",
                          "Duplicate commission entry",
                          "Default commission is below the paid amount. Review costs or keep the agreed amount as a manual entry.",
                          "Enter first and last name, email, phone and a complete address",
                          "Trade changed in another session. Reload before saving.",
                          "This trade disposition is read-only",
                          "Edit this vehicle through its current inventory or deal",
                          "This trade is attached to another opportunity",
                          "Trade VIN or stock number already exists in inventory. Review the existing vehicle first.",
                          "Complete the vehicle details before moving to inventory",
                          "Only your unsent drafts can be edited",
                          "Email settings changed. Refresh before saving.",
                          "Email template unavailable",
                          "Choose another automatic reply template or turn off the workflow before deleting this template.",
                          "Check the email template fields and personalization tokens.",
                          "Keep the signature under 3,000 characters.",
                          "Choose an automatic reply template.",
                          "Draft changed in another session. Reload before saving.",
                          "Select an active team member",
                          "Choose an active replacement for unfinished work",
                          "Only the owner can add managers",
                          "Only the owner can manage managers; owner access is protected",
                          "Manager access required to reassign an opportunity",
                          "Only managers can assign tasks to another user",
                          "You can only complete your own tasks",
                          "Login email cannot be changed here",
                          "Closed opportunity is read-only",
                          "Select an active opportunity",
                          "Complete the trade vehicle details or remove the trade before marking this deal sold.",
                          "This inventory vehicle has already been sold",
                          "Paperwork changed in another session. Reload before saving.",
                          "This template is used by an automation. Change the automation first.",
                          "Workflow changed. Refresh before saving.",
                          "Assigned salesperson or manager required",
                          "Record changed. Refresh before saving.",
                          ...titleErrors,
                          ...Object.values(recapDateErrors),
                          ...customerLinkErrors,
                          "Manager access required for funding changes",
                          "Enter the funded date",
                          "Check recon items",
                          "Sold inventory recon is read-only; adjust the sale accounting",
                          "This email has already entered delivery",
                        ].includes(error.message)
                      ? error.message
                      : "The change could not be saved. Refresh and try again.",
        },
        error.code === "42501"
          ? 403
          : error.code === "40001" || error.message === commissionPlanConflict
            ? 409
            : commissionPlanErrors.includes(error.message) ? 422 : 400,
      );
    after(async () => {
      await Promise.all([
        dispatchEmail(s.org_id),
        parsed.data.type === "queue_management_report"
          ? dispatchReports(s.org_id)
          : Promise.resolve(true),
      ]);
    });
    if (requestId) {
      let opportunityId: string | undefined;
      if (command.type === "convert_quick_quote" || command.type === "convert_quick_quote_existing") {
        const {data} = await db().from("dmcrm_quick_quote_conversions")
          .select("opportunity_id").eq("id", command.id).eq("org_id", s.org_id)
          .eq("actor", s.user_id).eq("customer_id", id).maybeSingle();
        opportunityId = data?.opportunity_id;
      }
      return json({id, opportunityId, committed: true, refresh: refreshAfterCommand(command.type)});
    }
    // Preserve the response expected by older browser tabs.
    try { return json({id, workspace:await workspace(s)}); }
    catch { return json({id, committed:true,error:"Saved. Refresh the page to see the updated record."}, 503); }
  } catch {
    return json(
      { error: "Could not save your change. Please try again." },
      503,
    );
  }
}
