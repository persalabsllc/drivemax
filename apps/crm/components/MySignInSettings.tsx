"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSettingsEdits } from "./useSettingsEdits";
import { staffPasswordSchema } from "../lib/team";

type Identity = { email: string; pendingEmail: string | null };
type Feedback = { message: string; error?: boolean; field?: string };
type Change = "email" | "password";

const endpoint = "/api/account/credentials";

const samplePassword = "DriveMaxDemo!";

function Result({
  feedback,
  action,
}: {
  feedback: Feedback | null;
  action: Change;
}) {
  return (
    <>
      <p
        className="my-sign-in-error"
        id={"my-" + action + "-error"}
        role="alert"
      >
        {feedback?.error ? feedback.message : ""}
      </p>
      <p className="my-sign-in-success" role="status">
        {feedback && !feedback.error ? feedback.message : ""}
      </p>
    </>
  );
}

export function MySignInSettings({
  demo,
  demoEmail = "staff@example.invalid",
}: {
  demo: boolean;
  demoEmail?: string;
}) {
  const [identity, setIdentity] = useState<Identity | null>(
    demo ? { email: demoEmail, pendingEmail: null } : null,
  );
  const [identityError, setIdentityError] = useState("");
  const [loadKey, setLoadKey] = useState(0);
  const [loading, setLoading] = useState(!demo);
  const [busy, setBusy] = useState<Change | null>(null);
  const [emailFeedback, setEmailFeedback] = useState<Feedback | null>(null);
  const [passwordFeedback, setPasswordFeedback] = useState<Feedback | null>(
    null,
  );
  const [hydrated, setHydrated] = useState(false);
  const [edits, setEdits] = useState({ email: false, password: false });
  useSettingsEdits(edits.email || edits.password);
  function trackEdits(action: Change, form: HTMLFormElement) {
    const edited = Array.from(
      form.querySelectorAll<HTMLInputElement>("input:not([type=hidden])"),
    ).some((field) => field.value.length > 0);
    setEdits((current) =>
      current[action] === edited ? current : { ...current, [action]: edited },
    );
    if (action === "email") setEmailFeedback(null);
    else setPasswordFeedback(null);
  }
  const active = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    setHydrated(true);
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (demo) {
      setIdentity({ email: demoEmail, pendingEmail: null });
      setLoading(false);
      setIdentityError("");
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setIdentityError("");
    void (async () => {
      try {
        const response = await fetch(endpoint, {
          cache: "no-store",
          signal: controller.signal,
        });
        const data = await response.json();
        if (
          !response.ok ||
          typeof data.email !== "string" ||
          !data.email ||
          (data.pendingEmail != null && typeof data.pendingEmail !== "string")
        ) {
          throw new Error(
            response.status === 401
              ? "Sign in again to see your account."
              : "Your sign-in details could not be loaded.",
          );
        }
        if (!controller.signal.aborted)
          setIdentity({
            email: data.email,
            pendingEmail: data.pendingEmail ?? null,
          });
      } catch (error) {
        if (!controller.signal.aborted) {
          setIdentity(null);
          setIdentityError(
            error instanceof Error &&
              error.message === "Sign in again to see your account."
              ? error.message
              : "Your sign-in details could not be loaded.",
          );
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [demo, demoEmail, loadKey]);

  async function submit(event: FormEvent<HTMLFormElement>, action: Change) {
    event.preventDefault();
    if (active.current || loading || !identity) return;
    const form = event.currentTarget;
    const feedback =
      action === "email" ? setEmailFeedback : setPasswordFeedback;
    const data = new FormData(form);
    const currentPassword = String(data.get("currentPassword") ?? "");
    const email = String(data.get("newEmail") ?? "")
      .trim()
      .toLowerCase();
    const password = String(data.get("newPassword") ?? "");

    feedback(null);
    if (
      action === "email" &&
      email.toLowerCase() === identity.email.toLowerCase()
    ) {
      feedback({
        error: true,
        field: "newEmail",
        message:
          "Enter an email address different from your current sign-in email.",
      });
      form.querySelector<HTMLInputElement>('[name="newEmail"]')?.focus();
      return;
    }
    if (action === "password") {
      if (!staffPasswordSchema.safeParse(password).success) {
        feedback({
          error: true,
          field: "newPassword",
          message: "Use a password between 12 and 128 characters.",
        });
        form.querySelector<HTMLInputElement>('[name="newPassword"]')?.focus();
        return;
      }
      if (password !== data.get("confirmPassword")) {
        feedback({
          error: true,
          field: "confirmPassword",
          message: "The new passwords don’t match.",
        });
        form
          .querySelector<HTMLInputElement>('[name="confirmPassword"]')
          ?.focus();
        return;
      }
      if (currentPassword === password) {
        feedback({
          error: true,
          field: "newPassword",
          message:
            "Choose a new password different from your current password.",
        });
        return;
      }
    }

    active.current = true;
    setBusy(action);
    try {
      if (demo) {
        if (currentPassword !== samplePassword) {
          feedback({
            error: true,
            field: "currentPassword",
            message: "The current password is incorrect.",
          });
          return;
        }
      } else {
        const change =
          action === "email"
            ? { action: "email", currentPassword, newEmail: email }
            : { action: "password", currentPassword, newPassword: password };
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify(change),
        });
        const result = await response.json();
        if (!mounted.current) return;
        if (!response.ok || result.ok !== true) {
          feedback({
            error: true,
            field:
              result.code === "incorrect_password"
                ? "currentPassword"
                : result.code === "weak_password"
                  ? "newPassword"
                  : undefined,
            message:
              typeof result.error === "string"
                ? result.error
                : "Your account change could not be confirmed.",
          });
          return;
        }
        const expectedStatus =
          action === "email" ? "confirmation_required" : "password_updated";
        if (result.status !== expectedStatus) {
          feedback({
            error: true,
            message:
              "Your account change could not be confirmed. Refresh your sign-in details.",
          });
          return;
        }
      }
      form.reset();
      setEdits((current) => ({ ...current, [action]: false }));
      if (action === "email") {
        setIdentity({ ...identity, pendingEmail: email });
        feedback({
          message: demo
            ? "Demo email change is awaiting confirmation."
            : "Email change requested.",
        });
      } else {
        feedback({
          message: demo
            ? "Demo password change complete."
            : "Your password has been updated.",
        });
      }
    } catch {
      if (mounted.current)
        feedback({
          error: true,
          message:
            "Your account change could not be confirmed. Check your sign-in details before trying again.",
        });
    } finally {
      active.current = false;
      if (mounted.current) setBusy(null);
    }
  }

  const unavailable = !hydrated || loading || !identity || busy !== null;
  return (
    <section className="panel my-sign-in" aria-labelledby="my-sign-in-heading">
      <header className="my-sign-in-header">
        <div>
          <h2 id="my-sign-in-heading">Sign-in details</h2>
          {loading && <p role="status">Loading sign-in details…</p>}
          {identity && (
            <dl className="my-sign-in-identity">
              <div>
                <dt>Sign-in email</dt>
                <dd>{identity.email}</dd>
              </div>
              {identity.pendingEmail && (
                <div>
                  <dt>Awaiting confirmation</dt>
                  <dd>{identity.pendingEmail}</dd>
                </div>
              )}
            </dl>
          )}
        </div>
        {!demo && !loading && (
          <button
            type="button"
            className="btn small"
            disabled={busy !== null}
            onClick={() => setLoadKey((k) => k + 1)}
          >
            {identityError ? "Retry" : "Refresh sign-in details"}
          </button>
        )}
      </header>
      {!demo && identity?.pendingEmail && (
        <p className="ops-help">
          Check your current and new inboxes for confirmation links. After opening
          the links, return here and select <strong>Refresh sign-in details</strong> to
          see which address is active.
        </p>
      )}
      {identityError && (
        <p className="my-sign-in-error" role="alert">
          {identityError}
        </p>
      )}
      {demo && (
        <p className="my-sign-in-demo">
          Demo mode. Use <code>{samplePassword}</code> as the current password
          and sample information for changes.
        </p>
      )}

      <div className="my-sign-in-panels">
        <form
          aria-labelledby="my-change-email"
          onChange={(e) => trackEdits("email", e.currentTarget)}
          onSubmit={(event) => void submit(event, "email")}
          method="post"
        >
          <h3 id="my-change-email">Change email</h3>
          <fieldset disabled={unavailable}>
            <label>
              New email
              <input
                name="newEmail"
                type="email"
                autoComplete="section-change-email email"
                autoCapitalize="none"
                spellCheck={false}
                inputMode="email"
                aria-invalid={emailFeedback?.field === "newEmail" || undefined}
                aria-describedby={
                  emailFeedback?.field === "newEmail"
                    ? "my-email-error"
                    : undefined
                }
                maxLength={250}
                required
              />
            </label>
            <label>
              Current password
              <input
                name="currentPassword"
                type="password"
                autoComplete="section-change-email current-password"
                aria-invalid={
                  emailFeedback?.field === "currentPassword" || undefined
                }
                aria-describedby={
                  emailFeedback?.field === "currentPassword"
                    ? "my-email-error"
                    : undefined
                }
                maxLength={2048}
                required
              />
            </label>
            <button className="btn" type="submit">
              {busy === "email" ? "Updating email…" : "Update email"}
            </button>
          </fieldset>
          <Result action="email" feedback={emailFeedback} />
        </form>
        <form
          aria-labelledby="my-change-password"
          onChange={(e) => trackEdits("password", e.currentTarget)}
          onSubmit={(event) => void submit(event, "password")}
          method="post"
        >
          <h3 id="my-change-password">Change password</h3>
          <fieldset disabled={unavailable}>
            {identity && (
              <input
                type="hidden"
                name="username"
                autoComplete="section-change-password username"
                value={identity.email}
              />
            )}
            <label>
              Current password
              <input
                name="currentPassword"
                type="password"
                autoComplete="section-change-password current-password"
                aria-invalid={
                  passwordFeedback?.field === "currentPassword" || undefined
                }
                aria-describedby={
                  passwordFeedback?.field === "currentPassword"
                    ? "my-password-error"
                    : undefined
                }
                maxLength={2048}
                required
              />
            </label>
            <label>
              New password
              <input
                name="newPassword"
                type="password"
                autoComplete="section-change-password new-password"
                minLength={12}
                maxLength={128}
                aria-invalid={
                  passwordFeedback?.field === "newPassword" || undefined
                }
                aria-describedby={
                  passwordFeedback?.field === "newPassword"
                    ? "my-password-length my-password-error"
                    : "my-password-length"
                }
                required
              />
              <small id="my-password-length">12–128 characters</small>
            </label>
            <label>
              Confirm new password
              <input
                name="confirmPassword"
                aria-invalid={
                  passwordFeedback?.field === "confirmPassword" || undefined
                }
                aria-describedby={
                  passwordFeedback?.field === "confirmPassword"
                    ? "my-password-error"
                    : undefined
                }
                maxLength={128}
                type="password"
                autoComplete="section-change-password new-password"
                required
              />
            </label>
            <button className="btn" type="submit">
              {busy === "password" ? "Updating password…" : "Update password"}
            </button>
          </fieldset>
          <Result action="password" feedback={passwordFeedback} />
        </form>
      </div>
    </section>
  );
}
