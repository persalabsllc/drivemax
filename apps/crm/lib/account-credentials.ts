import type { SupabaseClient, User } from "@supabase/supabase-js";
import { z } from "zod";

const passwordProof = z.string().min(1).max(2048);
export const credentialChange = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("email"),
    newEmail: z.string().trim().toLowerCase().pipe(z.email().max(250)),
    currentPassword: passwordProof,
  }),
  z.strictObject({
    action: z.literal("password"),
    newPassword: z.string().min(12).max(128),
    currentPassword: passwordProof,
  }),
]);

type Change = z.infer<typeof credentialChange>;
type CurrentAuth = Pick<SupabaseClient["auth"], "getUser" | "updateUser">;
type ProofAuth = Pick<SupabaseClient["auth"], "signInWithPassword" | "signOut">;
type ProviderError = { code?: string; status?: number; name?: string };

export class CredentialError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const signInAgain = () =>
  new CredentialError(
    401,
    "sign_in_required",
    "Sign in again to manage your account.",
  );
const unavailable = () =>
  new CredentialError(
    503,
    "unavailable",
    "The account service is unavailable. Please try again.",
  );
const incorrectPassword = () =>
  new CredentialError(
    400,
    "incorrect_password",
    "The current password is incorrect.",
  );

function providerError(error: ProviderError, verifying = false) {
  if (error.name === "AuthSessionMissingError") return signInAgain();
  if (error.status === 429 || error.code?.startsWith("over_")) {
    return new CredentialError(
      429,
      "rate_limited",
      "Too many attempts. Wait a few minutes and try again.",
    );
  }
  if (error.status != null && error.status >= 500) return unavailable();
  switch (error.code) {
    case "invalid_credentials":
    case "current_password_mismatch":
    case "current_password_required":
      return incorrectPassword();
    case "same_password":
      return new CredentialError(
        400,
        "same_password",
        "Choose a password different from your current password.",
      );
    case "weak_password":
      return new CredentialError(
        400,
        "weak_password",
        "Choose a stronger password with at least 12 characters.",
      );
    case "email_exists":
    case "user_already_exists":
      return new CredentialError(
        409,
        "email_unavailable",
        "That email address is unavailable. Choose another address.",
      );
    case "email_address_not_authorized":
      return new CredentialError(
        503,
        "confirmation_unavailable",
        "The sign-in email service could not deliver confirmation to this address. Ask your administrator to check the account email service.",
      );
    case "email_address_invalid":
      return new CredentialError(
        400,
        "invalid_email",
        "Enter an email address that can receive confirmation messages.",
      );
    case "user_sso_managed":
      return new CredentialError(
        403,
        "managed_account",
        "Manage these credentials with your organization's sign-in provider.",
      );
    case "reauthentication_needed":
    case "reauthentication_not_valid":
    case "insufficient_aal":
      return new CredentialError(
        403,
        "reauthentication_required",
        "Sign out and sign back in, then retry this change.",
      );
    case "session_not_found":
    case "session_expired":
    case "bad_jwt":
    case "user_not_found":
    case "user_banned":
      return signInAgain();
    default:
      if (error.status === 401)
        return verifying ? incorrectPassword() : signInAgain();
      return unavailable();
  }
}

function matchesActor(
  user: User | null,
  subject: string,
): user is User & { email: string } {
  return Boolean(
    user &&
    user.id === subject &&
    user.email &&
    user.email_confirmed_at &&
    !user.is_anonymous,
  );
}

export async function currentCredentials(subject: string, client: CurrentAuth) {
  const { data, error } = await client.getUser();
  if (error) throw providerError(error);
  if (!matchesActor(data.user, subject)) throw signInAgain();
  return { email: data.user.email, pendingEmail: data.user.new_email || null };
}

export async function changeCredentials(
  subject: string,
  change: Change,
  current: CurrentAuth,
  proof: ProofAuth,
  confirmationUrl: string,
  emailAvailable: (email: string) => Promise<boolean>,
) {
  const { email } = await currentCredentials(subject, current);
  if (change.action === "email" && change.newEmail === email.toLowerCase()) {
    throw new CredentialError(
      400,
      "same_email",
      "That is already your sign-in email.",
    );
  }

  // Verify with an isolated client. Signing in on the cookie client would replace
  // the existing staff session before the provider's returned identity was checked.
  const signed = await proof.signInWithPassword({
    email,
    password: change.currentPassword,
  });
  if (signed.error) throw providerError(signed.error, true);
  try {
    if (
      !signed.data.session ||
      !matchesActor(signed.data.user, subject) ||
      signed.data.user.email.toLowerCase() !== email.toLowerCase()
    )
      throw signInAgain();

    if (change.action === "email" && !(await emailAvailable(change.newEmail))) {
      throw new CredentialError(
        409,
        "email_unavailable",
        "That email address is unavailable. Choose another address.",
      );
    }

    // Use the original session for PKCE cookies and for native password changes,
    // which preserve the session that initiated the update.
    const updated =
      change.action === "email"
        ? await current.updateUser(
            { email: change.newEmail },
            { emailRedirectTo: confirmationUrl },
          )
        : await current.updateUser({
            password: change.newPassword,
            current_password: change.currentPassword,
          });
    if (updated.error) throw providerError(updated.error);
    if (!matchesActor(updated.data.user, subject)) throw signInAgain();
    if (change.action === "email") {
      if (
        updated.data.user.new_email?.toLowerCase() !== change.newEmail ||
        updated.data.user.email.toLowerCase() !== email.toLowerCase()
      ) {
        throw new CredentialError(
          409,
          "check_email_status",
          "Refresh your sign-in settings to check the email change.",
        );
      }
      return { ok: true, status: "confirmation_required" } as const;
    }
    return { ok: true, status: "password_updated" } as const;
  } finally {
    if (signed.data.session) {
      // Never revoke the browser's session. The provider may have already removed
      // this one-time proof session during a successful password change.
      try {
        await proof.signOut({ scope: "local" });
      } catch {
        /* No proof session is stored. */
      }
    }
  }
}
