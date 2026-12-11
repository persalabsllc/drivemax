/** The hosted verification link checks the mailbox before it returns here.
 * Staff still enter the CRM using their password and the existing idle policy.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  let reason = "email-change";
  if (params.has("message")) reason = "email-change-pending";
  if (params.has("error") || params.has("error_code"))
    reason = "email-change-link";
  return new Response(null, {
    status: 303,
    headers: {
      // A fixed fragment also replaces fragments supplied by the email provider.
      Location: `/login?reason=${reason}#signin-heading`,
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
