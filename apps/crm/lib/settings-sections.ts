import { canManage } from "./permissions";

const sections = [
  { id: "account", label: "My account", managersOnly: false },
  { id: "communications", label: "Communications", managersOnly: false },
  { id: "automations", label: "Automations", managersOnly: true },
  { id: "team", label: "Team", managersOnly: false },
  { id: "pricing", label: "Product pricing", managersOnly: true },
  { id: "dealership", label: "Dealership & data", managersOnly: false },
] as const;

export type SettingsSection = (typeof sections)[number]["id"];
export const settingsSections = (role: string) =>
  sections.filter((section) => !section.managersOnly || canManage(role));

export function readSettingsSection(
  raw: string | undefined | null,
  role: string,
): SettingsSection {
  return (
    settingsSections(role).find((section) => section.id === raw)?.id ??
    "account"
  );
}
