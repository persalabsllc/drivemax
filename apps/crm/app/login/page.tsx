import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { session } from "../../lib/server";
import Login from "./Login";
export const metadata: Metadata = { title: "Staff sign-in | Drive Max CRM" };
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{
    recover?: string;
    reason?: string;
    destination?: string;
  }>;
}) {
  const { recover, reason, destination } = await searchParams;
  const emailReturn =
    reason === "email-change" ||
    reason === "email-change-pending" ||
    reason === "email-change-link"
      ? reason
      : undefined;
  const signedIn = recover !== "1" && Boolean(await session());
  const openAccount = Boolean(emailReturn) || destination === "account";
  if (signedIn && !emailReturn) redirect(openAccount ? "/?view=settings" : "/");
  return (
    <Login
      timedOut={reason === "inactive"}
      emailReturn={emailReturn}
      signedIn={signedIn}
      openAccount={openAccount}
    />
  );
}
