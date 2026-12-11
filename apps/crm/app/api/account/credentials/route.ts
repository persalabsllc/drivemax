import { createClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { auth, db, session } from "../../../../lib/server";
import {
  changeCredentials,
  credentialChange,
  CredentialError,
  currentCredentials,
} from "../../../../lib/account-credentials";

import { limitedBody } from "../../../../lib/webhook-security";

function confirmationUrl(requestOrigin: string) {
  const origin =
    process.env.NODE_ENV === "production"
      ? "https://crm.drivemaxusedcars.com"
      : requestOrigin;
  return new URL("/auth/confirm", origin).href;
}

function json(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}
function failure(error: unknown) {
  if (error instanceof Error && error.message === "too_large")
    return json({ error: "Request too large.", code: "invalid_request" }, 413);
  if (error instanceof CredentialError)
    return json({ error: error.message, code: error.code }, error.status);
  return json(
    {
      error: "The account service is unavailable. Please try again.",
      code: "unavailable",
    },
    503,
  );
}
async function actor() {
  const staff = await session();
  if (!staff)
    throw new CredentialError(
      401,
      "sign_in_required",
      "Sign in again to manage your account.",
    );
  return staff;
}

export async function GET() {
  try {
    const staff = await actor();
    return json(await currentCredentials(staff.user_id, (await auth()).auth));
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest) {
  const origin = new URL(request.url).origin;
  if (request.headers.get("origin") !== origin)
    return json(
      { error: "Invalid request origin.", code: "invalid_origin" },
      403,
    );
  try {
    const staff = await actor();
    if (
      request.headers
        .get("content-type")
        ?.split(";")[0]
        ?.trim()
        .toLowerCase() !== "application/json"
    ) {
      return json(
        { error: "Send the account change as JSON.", code: "invalid_request" },
        415,
      );
    }
    const raw = await limitedBody(request, 16_000);
    let payload: unknown;
    try {
      payload = JSON.parse(raw.toString("utf8"));
    } catch {
      return json(
        { error: "Invalid account change.", code: "invalid_request" },
        400,
      );
    }
    const parsed = credentialChange.safeParse(payload);
    if (!parsed.success) {
      return json(
        {
          error:
            "Enter your current password and a valid new email or a new password of 12 to 128 characters.",
          code: "invalid_request",
        },
        400,
      );
    }
    const current = (await auth()).auth;
    const proof = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
        global: {
          fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }),
        },
      },
    ).auth;
    return json(
      await changeCredentials(
        staff.user_id,
        parsed.data,
        current,
        proof,
        confirmationUrl(origin),
        async (email) => {
          const { data, error } = await db().rpc(
            "dmcrm_account_email_available",
            {
              p_org: staff.org_id,
              p_actor: staff.user_id,
              p_email: email,
            },
          );
          if (error)
            throw new CredentialError(
              503,
              "unavailable",
              "Could not check this email address. Please try again.",
            );
          return data === true;
        },
      ),
    );
  } catch (error) {
    return failure(error);
  }
}
