export const callOutcomes = [
  "Connected",
  "Left voicemail",
  "No answer",
  "Wrong number",
] as const;
export type CallOutcome = (typeof callOutcomes)[number];

export function callNote(outcome: CallOutcome, notes: string) {
  return outcome + (notes.trim() ? "\n" + notes.trim() : "");
}

// Previously the outcome was embedded in the first line; older free text with
// no recognizable outcome stays an attempt until the customer replies.
export function connectedCall(body: string) {
  return /^(?:(?:inbound|outbound) call · )?(?:connected|spoke (?:to|with)\b[^\n]*)[.! ]*(?:\r?\n|$)/i.test(
    body.trim(),
  );
}

/** Provider subscription commands belong to history, outside the human reply queue. */
export function textCommand(m: {
  channel: string;
  direction: string;
  body: string;
}) {
  return (
    m.channel === "sms" &&
    m.direction === "inbound" &&
    /^(?:STOP|STOPALL|UNSUBSCRIBE|CANCEL|END|QUIT|REVOKE|OPT OUT|OPTOUT|START|UNSTOP|HELP)$/i.test(
      m.body.trim(),
    )
  );
}
