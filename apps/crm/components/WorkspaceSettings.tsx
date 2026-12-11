"use client";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import {
  Building2,
  Download,
  Mail,
  ShieldCheck,
  SlidersHorizontal,
  UsersRound,
  Workflow,
  UserRound,
} from "lucide-react";
import { canManage, type Command, type Workspace } from "../lib/model";
import { roleLabel } from "../lib/permissions";
import {
  readSettingsSection,
  settingsSections,
  type SettingsSection,
} from "../lib/settings-sections";
import type { WebsiteChatSettings } from "../lib/website-chat";
import { UserProfileSettings } from "./UserProfileSettings";
import { MySignInSettings } from "./MySignInSettings";
import {
  EmailSettingsPanel,
  FirstResponseSettings,
  SignatureEditor,
} from "./EmailSettings";
import { ProductPricingSettings } from "./ProductPricingSettings";
import { TeamSettings } from "./TeamSettings";
import { WorkflowSettings } from "./WorkflowSettings";
import { WebsiteChatSettingsPanel } from "./WebsiteChatInbox";
import { IntegrationSettings } from "./IntegrationSettings";
import { PushSettings } from "./PushSettings";
import { SettingsEdits } from "./useSettingsEdits";
import { SectionTitle } from "./ui";

const icons = {
  account: UserRound,
  communications: Mail,
  automations: Workflow,
  team: UsersRound,
  pricing: SlidersHorizontal,
  dealership: Building2,
};
type SettingsProps = {
  ws: Workspace;
  demo: boolean;
  busy: boolean;
  error: string;
  section?: string;
  run: (
    command: Command,
    message?: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  onRefresh: () => Promise<void>;
  onExport: () => void;
  onSection: (section: SettingsSection) => void;
  guard: RefObject<(() => boolean) | null>;
  onHoursSaved: (
    hours: NonNullable<Workspace["org"]["staffed_hours"]>,
    revision: number,
  ) => void;
};

export function WorkspaceSettings({
  ws,
  demo,
  busy,
  error,
  section,
  run,
  onRefresh,
  onExport,
  onSection,
  guard,
  onHoursSaved,
}: SettingsProps) {
  const sections = settingsSections(ws.member.role);
  const active = readSettingsSection(section, ws.member.role);
  const manager = canManage(ws.member.role);
  const [demoChat, setDemoChat] = useState<WebsiteChatSettings>();
  const tablist = useRef<HTMLDivElement>(null);
  const dirty = useRef(new Set<string>());
  const editedDialog = useRef<HTMLDialogElement | null>(null);
  const register = useCallback((id: string, edited: boolean) => {
    if (edited) dirty.current.add(id);
    else dirty.current.delete(id);
  }, []);
  useEffect(() => {
    const hasEdits = () =>
      dirty.current.size > 0 || !!editedDialog.current?.open;
    guard.current = () =>
      !hasEdits() || window.confirm("Discard your unsaved Settings changes?");
    function beforeUnload(event: BeforeUnloadEvent) {
      if (hasEdits()) {
        event.preventDefault();
        event.returnValue = "";
      }
    }
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      guard.current = null;
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [guard]);
  function moveFocus(e: KeyboardEvent<HTMLDivElement>) {
    const tabs = Array.from(
      tablist.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ??
        [],
    );
    const i = tabs.indexOf(e.target as HTMLButtonElement);
    if (i < 0) return;
    let next: number;
    switch (e.key) {
      case "ArrowLeft":
        next = (i + tabs.length - 1) % tabs.length;
        break;
      case "ArrowRight":
        next = (i + 1) % tabs.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = tabs.length - 1;
        break;
      default:
        return;
    }
    e.preventDefault();
    tabs[next]?.focus();
  }
  const firstResponse = (
    <FirstResponseSettings
      key={ws.email_settings?.revision ?? 0}
      ws={ws}
      busy={busy}
      run={run}
      manager={manager}
      demo={demo}
    />
  );
  return (
    <div className="workspace-settings">
      <div
        className="settings-tabs"
        role="tablist"
        aria-label="Settings sections"
        ref={tablist}
        onKeyDown={moveFocus}
      >
        {sections.map(({ id, label }) => {
          const Icon = icons[id];
          return (
            <button
              key={id}
              type="button"
              id={"settings-tab-" + id}
              role="tab"
              aria-selected={active === id}
              aria-controls="settings-active-panel"
              tabIndex={active === id ? 0 : -1}
              onClick={() => {
                if (id !== active) onSection(id);
              }}
            >
              <Icon size={16} aria-hidden="true" />
              {label}
            </button>
          );
        })}
      </div>
      <SettingsEdits.Provider value={register}>
        <div
          key={active}
          className="settings-content"
          role="tabpanel"
          id="settings-active-panel"
          aria-labelledby={"settings-tab-" + active}
          tabIndex={0}
          onChangeCapture={(event) => {
            const dialog = (event.target as HTMLElement).closest("dialog");
            if (dialog) editedDialog.current = dialog;
          }}
        >
          {active === "account" && (
            <>
              <UserProfileSettings ws={ws} run={run} busy={busy} />
              <MySignInSettings
                demo={demo}
                demoEmail={
                  demo
                    ? ws.staff.find(
                        (person) => person.id === ws.member.staff_id,
                      )?.email
                    : undefined
                }
              />
              <section className="panel settings-signature">
                <SignatureEditor
                  key={ws.email_signature?.revision ?? 0}
                  ws={ws}
                  run={run}
                  busy={busy}
                />
              </section>
              <PushSettings demo={demo} />
            </>
          )}
          {active === "communications" && (
            <>
              <EmailSettingsPanel
                ws={ws}
                busy={busy}
                run={run}
                error={error}
                demo={demo}
              />
              {manager ? (
                <>
                  <IntegrationSettings ws={ws} demo={demo} />
                  <WebsiteChatSettingsPanel
                    ws={ws}
                    demo={demo}
                    demoSettings={demoChat}
                    onDemoSave={setDemoChat}
                  />
                </>
              ) : (
                <section className="panel settings-first-response">
                  {firstResponse}
                </section>
              )}
            </>
          )}
          {active === "automations" && manager && (
            <>
              <section className="panel settings-first-response">
                {firstResponse}
              </section>
              <WorkflowSettings
                ws={ws}
                run={run}
                busy={busy}
                demo={demo}
                onHoursSaved={onHoursSaved}
              />
            </>
          )}
          {active === "team" && (
            <TeamSettings
              ws={ws}
              busy={busy}
              error={error}
              demo={demo}
              run={run}
              onAccountChanged={onRefresh}
            />
          )}
          {active === "pricing" && manager && (
            <ProductPricingSettings ws={ws} run={run} busy={busy} />
          )}
          {active === "dealership" && (
            <>
              <section className="panel settings-dealership">
                <SectionTitle title="Dealership details" />
                <dl className="settings-facts">
                  <div>
                    <dt>Dealership</dt>
                    <dd>{ws.org.name}</dd>
                  </div>
                  <div>
                    <dt>Account</dt>
                    <dd>{ws.member.name}</dd>
                  </div>
                  <div>
                    <dt>Your role</dt>
                    <dd>{roleLabel(ws.member.role)}</dd>
                  </div>
                  <div>
                    <dt>Timezone</dt>
                    <dd>Eastern Time</dd>
                  </div>
                  <div>
                    <dt>Environment</dt>
                    <dd>{demo ? "Interactive demo" : "Live workspace"}</dd>
                  </div>
                </dl>
              </section>
              {ws.member.role === "owner" && (
                <section className="panel settings-export">
                  <SectionTitle
                    title="Workspace export"
                    subtitle="Download customer, inventory, appointment, task, conversation and deal records as JSON."
                  />
                  <p>
                    Original documents are available in the deal jacket and
                    Document Vault. Bank registers have a separate backup.
                  </p>
                  <button type="button" className="btn" onClick={onExport}>
                    <Download size={16} />
                    Export workspace
                  </button>
                  <small>
                    <ShieldCheck size={15} />
                    {demo
                      ? "Sample workspace records"
                      : "Owner access · exports logged"}
                  </small>
                </section>
              )}
            </>
          )}
        </div>
      </SettingsEdits.Provider>
    </div>
  );
}
