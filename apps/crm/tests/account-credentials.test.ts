import assert from "node:assert/strict";
import { test } from "node:test";
import { registerHooks } from "node:module";
import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import {
  changeCredentials,
  credentialChange,
  CredentialError,
  currentCredentials,
} from "../lib/account-credentials";

const subject = "00000000-0000-4000-8000-000000000041";
const email = "operator@example.invalid";
const pending = "revised@example.invalid";
const password = "Example test password!";
const callback = "https://crm.example.invalid/auth/confirm";
const origin = "https://identity.example.invalid";

async function setup() {
  const state = {
    wrongSubject: false,
    signInError: "",
    updateError: "",
    pendingEmail: "",
    updates: [] as {
      body: Record<string, unknown>;
      session: string;
      redirect: string | null;
    }[],
    logouts: [] as { session: string; scope: string | null }[],
    proofEmails: [] as string[],
    reserved: false,
    availabilityChecks: 0,
    loginCount: 0,
  };
  const cookies = new Map<string, string>();
  const user = (id = subject) => ({
    id,
    email,
    email_confirmed_at: "2026-01-02T00:00:00Z",
    new_email: state.pendingEmail,
    aud: "authenticated",
    app_metadata: {},
    user_metadata: {},
    created_at: "2026-01-01T00:00:00Z",
  });
  const jwt = (id: string, number: number) => {
    const encode = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    return [
      encode({ alg: "HS256", typ: "JWT" }),
      encode({
        sub: id,
        session_id: number,
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
      "mock",
    ].join(".");
  };
  const fail = (code: string) =>
    Response.json(
      { code, msg: "Raw untrusted provider diagnostic" },
      {
        status: code === "over_request_rate_limit" ? 429 : 400,
        headers: { "X-Supabase-Api-Version": "2024-01-01" },
      },
    );
  const fetchProvider: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, origin);
    const session = (
      new Headers(init?.headers).get("Authorization") || ""
    ).replace(/^Bearer /, "");
    if (url.pathname.endsWith("/token")) {
      const body = JSON.parse(String(init?.body));
      state.proofEmails.push(body.email);
      if (state.signInError || body.password !== password)
        return fail(state.signInError || "invalid_credentials");
      const id = state.wrongSubject ? subject.replace("41", "42") : subject;
      state.loginCount++;
      return Response.json({
        access_token: jwt(id, state.loginCount),
        refresh_token: "mock-refresh-" + state.loginCount,
        expires_in: 3600,
        token_type: "bearer",
        user: user(id),
      });
    }
    if (url.pathname.endsWith("/logout")) {
      state.logouts.push({ session, scope: url.searchParams.get("scope") });
      return new Response(null, { status: 204 });
    }
    assert(url.pathname.endsWith("/user"), url.pathname);
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body));
      state.updates.push({
        body,
        session,
        redirect: url.searchParams.get("redirect_to"),
      });
      if (state.updateError) return fail(state.updateError);
      if (body.email) state.pendingEmail = body.email;
    }
    return Response.json(user());
  };
  const current = createServerClient(origin, "public-test-key", {
    cookieOptions: { name: "test-crm-session" },
    cookies: {
      getAll: () => [...cookies].map(([name, value]) => ({ name, value })),
      setAll: (entries) =>
        entries.forEach(({ name, value }) =>
          value ? cookies.set(name, value) : cookies.delete(name),
        ),
    },
    global: { fetch: fetchProvider },
  }).auth;
  const initial = await current.signInWithPassword({ email, password });
  assert.ifError(initial.error);
  const activeToken = initial.data.session!.access_token;
  const run = (input: unknown) =>
    changeCredentials(
      subject,
      credentialChange.parse(input),
      current,
      createClient(origin, "public-test-key", {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
        global: { fetch: fetchProvider },
      }).auth,
      callback,
      async () => {
        state.availabilityChecks++;
        return !state.reserved;
      },
    );
  return { current, run, state, cookies, activeToken };
}

test("reads only confirmed and pending email; verifies the current password before sending a PKCE email change from the original staff session", async () => {
  const { run, state, current, cookies, activeToken } = await setup();
  assert.deepEqual(await currentCredentials(subject, current), {
    email,
    pendingEmail: null,
  });
  assert.deepEqual(
    await run({
      action: "email",
      currentPassword: password,
      newEmail: " " + pending.toUpperCase() + " ",
    }),
    { ok: true, status: "confirmation_required" },
  );
  assert.deepEqual(await currentCredentials(subject, current), {
    email,
    pendingEmail: pending,
  });
  assert.deepEqual(state.proofEmails, [email, email]);
  assert.equal(state.updates.length, 1);
  assert.equal(state.updates[0].session, activeToken);
  assert.equal(state.updates[0].redirect, callback);
  assert.equal(state.updates[0].body.email, pending);
  assert.equal(state.updates[0].body.code_challenge_method, "s256");
  assert(state.updates[0].body.code_challenge);
  assert([...cookies.keys()].some((key) => key.includes("code-verifier")));
  assert.equal(state.logouts[0].scope, "local");
  assert.notEqual(state.logouts[0].session, activeToken);
  assert.equal(state.availabilityChecks, 1);
});

test("native password update sends both passwords only to the identity provider and keeps the browser session", async () => {
  const { run, state, current, activeToken } = await setup();
  const nextPassword = "New example password?";
  assert.deepEqual(
    await run({
      action: "password",
      currentPassword: password,
      newPassword: nextPassword,
    }),
    { ok: true, status: "password_updated" },
  );
  assert.deepEqual(
    state.updates.map((x) => x.body),
    [
      {
        password: nextPassword,
        current_password: password,
        code_challenge: null,
        code_challenge_method: null,
      },
    ],
  );
  assert.equal(state.updates[0].session, activeToken);
  assert.notEqual(state.logouts[0].session, activeToken);
  assert.equal(state.logouts[0].scope, "local");
  assert.equal(
    (await current.getSession()).data.session?.access_token,
    activeToken,
  );
  assert.equal(state.availabilityChecks, 0);
});

test("wrong current password, wrong proof subject and reserved team address cannot change an account", async () => {
  const { run, state, activeToken } = await setup();
  for (const [action, change] of [
    ["email", { newEmail: pending }],
    ["password", { newPassword: "Another test password!" }],
  ] as const) {
    await assert.rejects(
      run({ action, ...change, currentPassword: "wrong" }),
      (e: unknown) =>
        e instanceof CredentialError && e.code === "incorrect_password",
    );
  }
  state.wrongSubject = true;
  await assert.rejects(
    run({ action: "email", newEmail: pending, currentPassword: password }),
    (e: unknown) =>
      e instanceof CredentialError && e.code === "sign_in_required",
  );
  state.wrongSubject = false;
  state.reserved = true;
  await assert.rejects(
    run({ action: "email", newEmail: pending, currentPassword: password }),
    (e: unknown) =>
      e instanceof CredentialError && e.code === "email_unavailable",
  );
  assert.equal(state.availabilityChecks, 1);
  assert.equal(state.updates.length, 0);
  assert.equal(state.logouts.length, 2);
  assert(
    state.logouts.every(
      (item) => item.scope === "local" && item.session !== activeToken,
    ),
  );
});

test("errors preserve provider rate limits and reauthentication without exposing raw diagnostics", async () => {
  const { run, state } = await setup();
  for (const [code, expected, status] of [
    ["email_exists", "email_unavailable", 409],
    ["weak_password", "weak_password", 400],
    ["reauthentication_needed", "reauthentication_required", 403],
    ["over_request_rate_limit", "rate_limited", 429],
    ["unexpected_failure", "unavailable", 503],
  ] as const) {
    state.updateError = code;
    await assert.rejects(
      run({
        action: "password",
        newPassword: "Additional test password",
        currentPassword: password,
      }),
      (e: unknown) =>
        e instanceof CredentialError &&
        e.code === expected &&
        e.status === status &&
        !e.message.includes("untrusted"),
    );
  }
});

test("strict payloads exclude target users, roles and client-controlled redirects", () => {
  const valid = {
    action: "email",
    newEmail: pending,
    currentPassword: password,
  };
  for (const field of [
    "email",
    "id",
    "user_id",
    "staff_id",
    "actor",
    "role",
    "password",
    "emailRedirectTo",
  ]) {
    assert.equal(
      credentialChange.safeParse({ ...valid, [field]: "unexpected" }).success,
      false,
    );
  }
  assert.equal(
    credentialChange.safeParse({ ...valid, currentPassword: "" }).success,
    false,
  );
  assert.equal(
    credentialChange.safeParse({
      action: "password",
      newPassword: "too short",
      currentPassword: password,
    }).success,
    false,
  );
});

test("credential routes reject unauthenticated and cross-origin requests without touching the provider or caching credentials", async (t) => {
  const imports = registerHooks({
    resolve(specifier, context, next) {
      return specifier === "server-only"
        ? next(specifier, {
            ...context,
            conditions: [...context.conditions, "react-server"],
          })
        : next(specifier, context);
    },
  });
  t.after(() => imports.deregister());
  const { GET, POST } = await import("../app/api/account/credentials/route");
  const url = "https://crm.example.invalid/api/account/credentials";
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected provider call");
  });
  const previous = process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  t.after(() => {
    if (previous !== undefined) process.env.NEXT_PUBLIC_SUPABASE_URL = previous;
  });
  const request = (origin: string) =>
    new NextRequest(url, {
      method: "POST",
      headers: { origin, "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "email",
        newEmail: pending,
        currentPassword: password,
      }),
    });
  const unauthorized = [await GET(), await POST(request(new URL(url).origin))];
  for (const response of unauthorized) {
    assert.equal(response.status, 401);
    assert.match(response.headers.get("cache-control") || "", /no-store/);
    assert.equal((await response.json()).code, "sign_in_required");
  }
  const foreign = await POST(request("https://other.example.invalid"));
  assert.equal(foreign.status, 403);
  assert.equal((await foreign.json()).code, "invalid_origin");
});
