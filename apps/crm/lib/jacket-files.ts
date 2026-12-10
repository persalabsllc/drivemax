import type { Workspace } from "./model";
import type { DealFile } from "./sales-work";

export function saleForFile(ws: Workspace, file: DealFile) {
  const link = ws.title_documents?.find((d) => d.file_id === file.id);
  if (link) return ws.title_cases?.find((c) => c.id === link.case_id)?.sale_id;
  const time = Date.parse(file.created_at);
  return ws.sales
    ?.filter((s) => s.opportunity_id === file.opportunity_id)
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .find((s) => !s.unwound_at || time <= Date.parse(s.unwound_at))?.id;
}
export function jacketFiles(
  ws: Workspace,
  opportunity: string,
  saleId?: string,
) {
  return (ws.deal_files ?? []).filter(
    (f) => f.opportunity_id === opportunity && saleForFile(ws, f) === saleId,
  );
}
