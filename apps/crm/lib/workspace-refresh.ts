import type { Command, Workspace } from "./model";
import type { workspaceTables } from "./workspace-records";

type Table = (typeof workspaceTables)[number];
// Cross-department work (such as closing a deal) refreshes the complete workspace.
// Small writes and background report status checks can load just their related records.
export const refreshGroups = {
  team: ["staff"],
  reports: ["report_runs", "saved_reports", "management_events"],
  tasks: ["tasks", "activities", "sales_events"],
  conversations: [
    "messages",
    "activities",
    "sales_events",
    "tasks",
    "deal_progress",
    "workflow_jobs",
  ],
  progress: ["deal_progress", "activities", "sales_events", "tasks"],
} as const satisfies Record<string, readonly Table[]>;
export type RefreshGroup = keyof typeof refreshGroups;
export function refreshAfterCommand(
  type: Command["type"],
): RefreshGroup | "all" {
  switch (type) {
    case "save_staff_commission_plan":
      return "team";
    case "complete_task":
    case "create_task":
      return "tasks";
    case "save_message":
    case "delete_message_draft":
      return "conversations";
    case "save_deal_progress":
      return "progress";
    case "queue_management_report":
    case "save_management_report":
      return "reports";
    default:
      return "all";
  }
}
export function workspaceIdentity(ws: Workspace) {
  return [ws.org.id, ws.member.id, ws.member.staff_id, ws.member.role].join(
    "/",
  );
}
