// Deal drafts are anchored to [stock, VIN, vehicle description, trade, proposal].
// Only the proposal can differ when offering to recover an earlier pencil.
export function deskDraftMatch(
  stored: string,
  current: string,
): "current" | "earlier" | null {
  if (stored === current) return "current";
  try {
    const before = JSON.parse(stored);
    const after = JSON.parse(current);
    if (
      !Array.isArray(before) ||
      !Array.isArray(after) ||
      before.length !== 5 ||
      after.length !== 5
    )
      return null;
    return JSON.stringify(before.slice(0, 4)) ===
      JSON.stringify(after.slice(0, 4))
      ? "earlier"
      : null;
  } catch {
    return null;
  }
}
