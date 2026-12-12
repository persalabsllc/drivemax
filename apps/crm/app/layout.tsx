import type { Metadata } from "next";
import "./globals.css";
import "./customer-quote.css";
import "./operations.css";
import "./appointments.css";
import "./fi-menu.css";
import "./staff.css";
import "./inventory-print.css";
import "./sales-work.css";
import "./overview.css";
import "./profile-vehicles.css";
import "./appraisals.css";
import "./document-vault.css";
import "./title-clerk.css";
import "./overview-colors.css";
import "./vin-scanner.css";
import "./customer-links.css";
import "./customer-profile.css";
import "./license-scanner.css";
import "./business.css";
import "./management.css";
import "./signin.css";
import "./my-sign-in-settings.css";
import "./desking-profit.css";
import "./desk-agreement.css";
import "./lender-finance.css";
import "./protection.css";
import "./protection-pricing.css";
import "./website-chat.css";
import "./website-activity.css";
import "./customer-gallery.css";
import "./company-checks.css";
import "./payments.css";
import "./workspace-navigation.css";
import "./workspace-settings.css";
import "./desk-shell.css";
import "./desk-pencil.css";
import "./profile-overview.css";
import "./collections.css";
export const metadata: Metadata = {
  title: "Drive Max CRM",
  applicationName: "Drive Max CRM",
  description:
    "Drive Max staff workspace for customers, appointments, inventory, deals and follow-up.",
  robots: { index: false, follow: false },
  icons: { icon: "/favicon.svg" },
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
