"use client";
import { RepeatInquiryReview } from "./RepeatInquiryReview";
import { VisitCheckout } from "./VisitCheckout";
import {
  callNote,
  callOutcomes,
  type CallOutcome,
} from "../lib/contact-outcomes";
import { WebsiteActivity } from "./WebsiteActivity";
import type { ProfileTab as Tab } from "../lib/workspace-navigation";
import { canDesk } from "../lib/permissions";
import { pricingForDeal } from "../lib/protection-pricing";
import { FacebookThread } from "./FacebookThread";
import { customerActivity } from "../lib/activity";
import { CustomerWorkflows } from "./WorkflowSettings";
import { BuyerPreferences } from "./BuyerMatches";
import { ServiceWorkspace } from "./ServiceWorkspace";
import { SaleReview } from "./SaleReview";
import { titleStatuses } from "../lib/title-clerk";
import { jacketQuote, recommendedPack } from "../lib/deal-jacket";
import { DealDelivery } from "./DealDelivery";
import { useEffect, useRef, useState } from "react";
import { DealDeskShell } from "./DealDeskShell";
import { DeskSigningDocuments } from "./DeskSigningDocuments";
import { vehicleName } from "../lib/vehicles";
import {
  Plus,
  Phone,
  Mail,
  Printer,
  DoorOpen,
  MoreHorizontal,
  CheckCircle2,
  FileText,
  StickyNote,
  MessageSquare,
  Car,
  ArrowLeftRight,
  Pencil,
} from "lucide-react";
import {
  type Workspace,
  type Customer,
  type Command,
  type Opportunity,
  type Quote,
  type Task,
  opportunityOpen,
  opportunityCustomer,
  dayKey,
  isOpenTask,
  canManage,
  myStaffId,
  visibleTasks,
} from "../lib/model";
import { personFromCustomer, fullName } from "../lib/people";
import { Badge, Modal } from "./ui";
import { CustomerForm } from "./CustomerForm";
import { CustomerLicense } from "./CustomerLicense";
import { CoBuyerDialog } from "./CoBuyerPicker";
import { MergeCustomers } from "./MergeCustomers";
import { AppointmentDialog, CustomerAppointments } from "./Appointments";
import type { Appointment } from "../lib/appointments";
import { OpportunityForm } from "./OpportunityForm";
import { InsuranceForm } from "./InsuranceForm";
import {
  Communications,
  MessageComposer,
  CustomerTasks,
  TaskAction,
  type Compose,
} from "./Communications";
import { DealRecap } from "./DealRecap";
import { Desking } from "./Desking";
import dynamic from "next/dynamic";
const SoldPack = dynamic(() => import("./SoldPack").then((m) => m.SoldPack), {
  ssr: false,
});
export function CustomerProfile({
  ws,
  customer,
  demo,
  busy,
  error,
  run,
  onClose,
  onPrintQuote,
  onRefresh,
  onOpenCustomer,
  initialTab = "Activity",
  initialOpportunityId,
  pencilFocus,
  initialNewOpportunity = false,
  onNavigate,
  onBackToCustomer,
}: {
  ws: Workspace;
  customer: Customer;
  demo: boolean;
  busy: boolean;
  error: string;
  run: (p: Command, message?: string) => Promise<{ ok: boolean; id?: string }>;
  onClose: () => void;
  onPrintQuote: (c: Customer, q: Quote) => void;
  onRefresh?: () => Promise<void>;
  onOpenCustomer?: (customer: Customer, opportunityId?: string | null) => void;
  initialTab?: Tab;
  initialOpportunityId?: string | null;
  pencilFocus: Map<string, { proposal: string; history: string }>;
  initialNewOpportunity?: boolean;
  onNavigate?: (tab: string, opportunityId: string | null, deskMenu?: boolean) => void;
  onBackToCustomer: (opportunityId: string) => void;
}) {
  const [compose, setCompose] = useState<Compose | null>(null),
    [appointmentDialog, setAppointmentDialog] = useState<
      Appointment | "new" | null
    >(null),
    [taskAction, setTaskAction] = useState<Task | null>(null),
    [recap, setRecap] = useState<string | null>(null),
    [unwindReason, setUnwindReason] = useState("");
  const opportunities = ws.opportunities
      .filter((o) => o.customer_id === customer.id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at)),
    active = opportunities.filter(opportunityOpen);
  const [selected, setSelected] = useState<string | null>(
      () =>
        initialOpportunityId === undefined
          ? active[0]?.id ?? opportunities[0]?.id ?? null
          : initialOpportunityId,
    ),
    [tab, setTab] = useState<Tab>(
      initialTab === "Desking" && (!canDesk(ws.member.role) || !opportunities.length)
        ? "Activity"
        : initialTab,
    ),
    [modal, setModal] = useState<
      | "unwind"
      | "customer"
      | "merge"
      | "co-buyer"
      | "new-opportunity"
      | "edit-opportunity"
      | "edit-vehicle"
      | "edit-trade"
      | "sold"
      | "signing-documents"
      | "lost"
      | "pack"
      | "pack-choice"
      | "mvr2"
      | "task"
      | "contact"
      | "activity-log"
      | null
    >(initialNewOpportunity ? "new-opportunity" : null),
    [packVariant, setPackVariant] = useState<"with-trade" | "without-trade">(
      "without-trade",
    ),
    [note, setNote] = useState(""),
    [callOutcome, setCallOutcome] = useState<CallOutcome>("Connected"),
    [kind, setKind] = useState<"note" | "call" | "email" | "sms">("note"),
    [reason, setReason] = useState("");
  const [menuRequest, setMenuRequest] = useState(() =>
    initialTab === "Desking" && typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("desk") === "fi-menu" ? 1 : 0
  );
  const [pencilRestore, setPencilRestore] = useState(0);
  const deskTrigger = useRef<HTMLButtonElement>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (tab === "Desking") return;
    const trigger = window.history.state?.crmDeskTrigger;
    if (!trigger) return;
    const target = trigger === "menu" ? menuTrigger.current : deskTrigger.current;
    const tools = target?.closest("details");
    if (tools) tools.open = true;
    target?.focus();
  }, [tab]);
  const o = opportunities.find((o) => o.id === selected),
    effective = o ? opportunityCustomer(customer, o) : customer,
    closed = !!o && !opportunityOpen(o),
    visit = ws.visits.find(
      (v) => v.customer_id === customer.id && !v.departed_at,
    ),
    activities = customerActivity(ws, customer.id);
  const quoteIds = o ? ws.quotes.filter(q => q.opportunity_id === o.id).map(q => q.id) : [];
  const quoteHistory = quoteIds.sort().join(",");
  const focusKey = [ws.org.id, ws.member.id, selected].join("/");
  const previousPencil = pencilFocus.get(focusKey);
  const workingQuoteId = previousPencil?.history === quoteHistory ? previousPencil.proposal : undefined;
  function focusPencil(proposal: string) {
    // Remember which version was opened across a trip to the buyer's profile.
    // A later proposal from another desk still follows the usual recovery prompt.
    const history = quoteIds.includes(proposal) ? quoteHistory : [...quoteIds, proposal].sort().join(",");
    pencilFocus.set(focusKey, { proposal, history });
    setPencilRestore(n => n + 1);
  }
  const requestedTestDrive =
    o &&
    ws.tasks.some(
      (t) =>
        t.opportunity_id === o.id &&
        t.title === "Confirm website test drive" &&
        !t.completed_at &&
        !t.canceled_at,
    );
  const preferredVisit = requestedTestDrive
    ? ws.activities
        .filter(
          (a) =>
            a.opportunity_id === o?.id &&
            a.kind === "system" &&
            a.body.includes("Test drive request"),
        )
        .sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
        ?.body.match(/Requested visit \(awaiting confirmation\): ([^\n]+)/)?.[1]
    : undefined;
  const manager = canManage(ws.member.role),
    me = myStaffId(ws),
    assigned = o ? o.assigned_to : customer.assigned_to;
  const person = personFromCustomer(effective),
    co = effective.co_buyer;
  const interestVehicle = closed
    ? o?.vehicle_details
    : (ws.inventory.find((v) => v.id === o?.inventory_id) ??
      o?.vehicle_details);
  function goTo(next: Tab, deskMenu = false, opportunityId = o?.id ?? null) {
    if (next === "Desking" && (!canDesk(ws.member.role) || !opportunityId)) return;
    setTab(next);
    if (deskMenu) setMenuRequest((request) => request + 1);
    onNavigate?.(next, opportunityId, deskMenu);
  }
  const activeTask =
    o &&
    visibleTasks(ws)
      .filter((t) => t.opportunity_id === o.id && isOpenTask(t))
      .sort((a, b) => a.due_date.localeCompare(b.due_date))[0];
  const titleCase =
    o &&
    (ws.title_cases ?? []).find(
      (c) =>
        c.opportunity_id === o.id &&
        c.sale_id ===
          ws.sales?.find(
            (s) => s.opportunity_id === o.id && s.status === "sold",
          )?.id,
    );
  const hasDesk = canDesk(ws.member.role);
  const groupTabs: { name: string; tabs: Tab[] }[] = [
    { name: "Overview", tabs: ["Activity"] },
    { name: "Deal", tabs: ["Deal", "Delivery", "Desking", "Insurance", "Service"] },
    { name: "Conversations", tabs: ["Texts", "Emails", "Facebook", "Website"] },
    { name: "Follow-up", tabs: ["Follow-up"] },
    { name: "Details", tabs: ["Details", "Wish list"] },
  ];
  const activeGroup =
    groupTabs.find((g) => g.tabs.includes(tab)) ?? groupTabs[0];
  function choose(id: string | null) {
    setSelected(id);
    const next = !id && (tab === "Desking" || tab === "Delivery") ? "Deal" : tab;
    if (next !== tab) setTab(next);
    onNavigate?.(next, id);
    setNote("");
  }
  function openLog(type: typeof kind) {
    setKind(type);
    setModal("activity-log");
  }
  return (
    <>
      {tab === "Desking" && o && hasDesk ? (
        <DealDeskShell
          buyer={effective.name}
          vehicle={(interestVehicle && vehicleName(interestVehicle)) || o.vehicle_interest || o.title}
          stock={interestVehicle?.stock_number}
          onBack={() => onBackToCustomer(o.id)}
        >
          {(actions) => (
            <>
              {error && <p className="form-error" role="alert">{error}</p>}
              <Desking
                actionSlot={actions}
                workingQuoteId={workingQuoteId}
                onOpenPencil={q => focusPencil(q.id)}
                dealership={ws.org.name}
                key={[
                  o.id,
                  o.updated_at,
                  o.agreed_quote_id,
                  workingQuoteId || "",
                  pencilRestore,
                  quoteHistory,
                ].join(":")}
                customer={effective}
                opportunity={o}
                inventory={ws.inventory}
                quotes={ws.quotes}
                canViewProfit={canDesk(ws.member.role)}
                pricing={pricingForDeal(ws, o.id)}
                accounting={
                  manager
                    ? ws.sales?.find(
                        (s) => s.opportunity_id === o.id && s.status === "sold",
                      )?.accounting
                    : undefined
                }
                busy={busy}
                openMenuRequest={menuRequest}
                onMenuHandled={() => setMenuRequest(0)}
                onMenuChange={(open) => onNavigate?.("Desking", o.id, open)}
                onPrepareSigning={
                  o.agreed_quote_id ||
                  o.status === "sold" ||
                  ws.protection_contracts?.some(
                    (c) =>
                      c.org_id === o.org_id &&
                      c.opportunity_id === o.id &&
                      c.customer_id === customer.id,
                  )
                    ? () => setModal("signing-documents")
                    : undefined
                }
                persistDraft={!demo}
                draftScope={ws.org.id + "/" + ws.member.id}
                onAccept={(q) =>
                  run(
                    {
                      type: "accept_deal_quote",
                      id: o.id,
                      quote_id: q.id,
                      expected_agreed_quote_id: o.agreed_quote_id ?? null,
                    },
                    "Agreed proposal recorded",
                  )
                }
                onReview={() => setModal("sold")}
                onSave={async (p) => {
                  const result = await run(p, "Proposal saved");
                  if (result.ok && result.id && p.type === "save_quote") {
                    focusPencil(result.id);
                  }
                  return result;
                }}
                onPrint={(q) => onPrintQuote(effective, q)}
                onShare={(q, channel) =>
                  setCompose({ channel, quote: q, opportunity_id: o.id })
                }
                onEdit={() => setModal("edit-opportunity")}
              />
            </>
          )}
        </DealDeskShell>
      ) : (
      <Modal
        title="Customer profile"
        className="customer-profile-modal"
        wide
        onClose={onClose}
      >
        <header className="profile-header">
          <div className="profile-top">
            <CustomerLicense customerId={customer.id} name={customer.name} demo={demo} />
            <div className="profile-identity">
              <h2>{customer.name}</h2>
              <div className="profile-contact">
                <span><Phone size={14} />{customer.phone || "No phone added"}</span>
                <span><Mail size={14} />{customer.email || "No email added"}</span>
              </div>
              <div className="profile-tags">
                <span className={active.length ? "active-opportunity-tag" : "no-opportunity-tag"}>
                  {active.length
                    ? `${active.length} active ${active.length === 1 ? "opportunity" : "opportunities"}`
                    : "No active opportunity"}
                </span>
                <span>{customer.source}</span>
              </div>
            </div>
          </div>
          <div className="profile-toolbar">
            <button className="btn primary small" onClick={() => setModal("contact")}>
              <MessageSquare size={15} />Contact
            </button>
            <button className="btn small" onClick={() => openLog("call")}>
              <Phone size={14} />Log call
            </button>
            <button className="btn small" disabled={!manager && assigned !== me} onClick={() => setModal("task")}>
              <Plus size={14} />Add task
            </button>
            {visit && <VisitCheckout ws={ws} visit={visit} busy={busy} run={run} />}
            <details className="profile-menu"
              onBlur={e => {
                if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
              }}
              onKeyDown={e => {
                if (e.key !== "Escape" || !e.currentTarget.open) return;
                e.preventDefault();
                e.stopPropagation();
                e.currentTarget.open = false;
                e.currentTarget.querySelector("summary")?.focus();
              }}
            >
              <summary className="btn small"><MoreHorizontal size={15} />More</summary>
              <div className="profile-menu-content" onClick={e => {
                if (e.target instanceof Element && e.target.closest("button")) {
                  const menu = e.currentTarget.closest("details");
                  if (menu) { menu.open = false; menu.querySelector("summary")?.focus(); }
                }
              }}>
                {!visit && (
                  <button
                    className="btn small"
                    disabled={busy}
                    onClick={() =>
                      run(
                        {
                          type: "check_in",
                          customer_id: customer.id,
                          opportunity_id: o && o.status !== "lost" ? o.id : null,
                        },
                        "Checked into the showroom",
                      )
                    }
                  >
                    <DoorOpen size={15} />
                    Check in
                  </button>
                )}
                <button className="btn small" onClick={() => setModal("customer")}>Edit customer</button>
                {manager && <button className="btn small" onClick={() => setModal("merge")}>Merge duplicate</button>}
              </div>
            </details>
          </div>
        </header>
        <section className="profile-context" aria-label="Selected opportunity">
          <label className="profile-context-field">
            <span className="profile-field-label">Opportunity</span>
            <select value={selected ?? ""} onChange={e => {
              if (e.target.value === "new") setModal("new-opportunity");
              else choose(e.target.value || null);
            }}>
              <option value="">General customer</option>
              {opportunities.map(item => (
                <option value={item.id} key={item.id}>
                  {item.title} · {item.status.replaceAll("_", " ")} · {item.sold_on || dayKey(item.created_at)}
                </option>
              ))}
              <option value="new">+ New opportunity…</option>
            </select>
          </label>
          <div className="profile-context-field">
            <span className="profile-field-label">Vehicle of interest</span>
            <strong>{o?.vehicle_interest || (o ? "Not selected" : "—")}</strong>
          </div>
          <div className="profile-context-field">
            <span className="profile-field-label">Stage</span>
            {o ? <Badge value={o.status} /> : <span>—</span>}
          </div>
          {o ? (
            <label className="profile-context-field opportunity-assignee">
              <span className="profile-field-label">Assigned salesperson</span>
              <select
                value={o.assigned_to ?? ""}
                disabled={busy || !manager}
                onChange={(e) =>
                  run(
                    {
                      type: "assign_opportunity",
                      id: o.id,
                      assigned_to: e.target.value || null,
                    },
                    "Salesperson and unfinished follow-ups updated",
                  )
                }
              >
                <option value="">Unassigned · manager queue</option>
                {ws.staff
                  .filter((m) => m.active || m.id === o.assigned_to)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                      {!m.active ? " (inactive)" : ""}
                    </option>
                  ))}
              </select>
            </label>
          ) : (
            <div className="profile-context-field">
              <span className="profile-field-label">Assigned salesperson</span>
              <strong>{ws.staff.find(staff => staff.id === customer.assigned_to)?.name || "Unassigned"}</strong>
            </div>
          )}
        </section>
        <nav className="profile-nav" aria-label="Customer workspace sections">
          {groupTabs.map(group => (
            <button key={group.name} className={group === activeGroup ? "active" : ""}
              aria-current={group === activeGroup ? "page" : undefined} onClick={() => goTo(group.tabs[0])}>
              {group.name}
            </button>
          ))}
        </nav>
        {(activeGroup.name === "Conversations" || activeGroup.name === "Details") && (
          <div className="profile-panel-tools">
            <label>{activeGroup.name === "Conversations" ? "Channel" : "View"}
              <select value={tab} onChange={e => goTo(e.target.value as Tab)}>
                {activeGroup.tabs.map(t => <option value={t} key={t}>{t === "Details" ? "Customer details" : t}</option>)}
              </select>
            </label>
          </div>
        )}
        {activeGroup.name === "Deal" && tab !== "Deal" && (
          <div className="profile-panel-tools">
            <button className="text-btn" onClick={() => goTo("Deal")}>Back to deal overview</button>
          </div>
        )}
        {error && (
          <p className="form-error profile-error" role="alert">
            {error}
          </p>
        )}
        {tab === "Deal" && (
          <div className="profile-deal-panel">
            <div className="profile-deal-heading">
              <div>
                <h3>{o?.title || "General customer"}</h3>
                {o ? (
                  <p>
                    {o.sold_on ? `Sold ${o.sold_on}`
                      : o.status === "lost" ? o.lost_reason || "Closed without a sale" : o.source}
                  </p>
                ) : <p>Choose an opportunity to view its vehicle and deal actions.</p>}
              </div>
              <button className="btn small" onClick={() => setModal("new-opportunity")}>
                <Plus size={14} />New opportunity
              </button>
              {o && !closed && (
                <button className="btn small" onClick={() => setModal("edit-opportunity")}>Edit opportunity</button>
              )}
            </div>
            {o && (
              <>
                <div className="profile-vehicles">
                  <button
                    type="button"
                    className="profile-vehicle-card interest-card"
                    aria-label="Edit vehicle of interest"
                    disabled={busy || closed}
                    onClick={() => setModal("edit-vehicle")}
                  >
                    <span className="vehicle-card-heading">
                      <small>VEHICLE OF INTEREST</small>
                      <Car size={19} aria-hidden="true" />
                    </span>
                    <strong>{o.vehicle_interest || "Not selected yet"}</strong>
                    <span className="vehicle-card-detail">
                      {[
                        interestVehicle?.stock_number &&
                          `Stock #${interestVehicle.stock_number}`,
                        interestVehicle?.mileage != null &&
                          `${interestVehicle.mileage.toLocaleString()} miles`,
                      ]
                        .filter(Boolean)
                        .join(" · ") || "Choose inventory or enter a vehicle"}
                    </span>
                    <span className="vehicle-card-action">
                      {closed ? (
                        "Closed opportunity · read only"
                      ) : (
                        <>
                          <Pencil size={13} aria-hidden="true" />
                          {o.vehicle_interest ? "Change vehicle" : "Select a vehicle"}
                        </>
                      )}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="profile-vehicle-card trade-card"
                    aria-label="Edit trade-in"
                    disabled={busy || closed}
                    onClick={() => setModal("edit-trade")}
                  >
                    <span className="vehicle-card-heading">
                      <small>TRADE-IN</small>
                      <ArrowLeftRight size={19} aria-hidden="true" />
                    </span>
                    <strong>{o.trade_vehicle || "No trade-in"}</strong>
                    <span className="vehicle-card-detail">
                      {o.trade
                        ? `${o.trade.vin} · ${o.trade.mileage.toLocaleString()} miles`
                        : "Add the customer's trade vehicle"}
                    </span>
                    <span className="vehicle-card-action">
                      {closed ? (
                        "Closed opportunity · read only"
                      ) : (
                        <>
                          <Pencil size={13} aria-hidden="true" />
                          {o.trade_vehicle ? "Edit trade details" : "Add a trade-in"}
                        </>
                      )}
                    </span>
                  </button>
                </div>
                <div className="deal-co-buyer">
                  <div>
                    <strong>Co-buyer</strong>
                    <span>
                      {co ? fullName(co) : "No co-buyer on this opportunity"}
                    </span>
                    {closed && <small>Recorded when this deal closed</small>}
                  </div>
                  {o.co_buyer_id &&
                    ws.customers.some((c) => c.id === o.co_buyer_id) && (
                      <button
                        className="btn small"
                        onClick={() =>
                          onOpenCustomer?.(
                            ws.customers.find((c) => c.id === o.co_buyer_id)!,
                          )
                        }
                      >
                        Open co-buyer profile
                      </button>
                    )}
                  {!closed && (
                    <button
                      className="btn small"
                      disabled={busy || (!manager && assigned !== me)}
                      onClick={() => setModal("co-buyer")}
                    >
                      {co ? "Manage co-buyer" : "Add co-buyer"}
                    </button>
                  )}
                </div>
                <div className="jacket-context">
                  <small>
                    {interestVehicle?.stock_number ? "Stock " + interestVehicle.stock_number : "Stock not linked"}
                    {" · "}{interestVehicle?.vin || "VIN needed"}
                  </small>
                  <small>
                    Next · {activeTask
                      ? activeTask.title + " · " + activeTask.due_date
                      : o.status === "sold"
                        ? titleCase ? titleStatuses[titleCase.status] : "Review delivery file"
                        : "Set next action"}
                  </small>
                </div>
              </>
            )}
            <div className="profile-deal-tools">
              <details>
                <summary>Deal tools</summary>
                <div className="ops-actions">
                  {o && (
                    <>
                      {hasDesk && (
                        <button
                          className="btn small"
                          ref={deskTrigger}
                          onClick={() => goTo("Desking")}
                        >
                          Desk
                        </button>
                      )}
                      {hasDesk && (
                        <button
                          className="btn small"
                          ref={menuTrigger}
                          onClick={() => goTo("Desking", true)}
                        >
                          F&amp;I menu
                        </button>
                      )}
                      <button
                        className="btn small"
                        onClick={() => goTo("Delivery")}
                      >
                        Delivery / funding
                      </button>
                      {titleCase && (
                        <a
                          className="btn small"
                          href={"?view=title-clerk&case=" + titleCase.id}
                        >
                          Title file
                        </a>
                      )}
                    </>
                  )}
                  <button className="btn small" onClick={() => goTo("Insurance")}>Insurance</button>
                  {manager && <button className="btn small" onClick={() => goTo("Service")}>Service</button>}
                </div>
              </details>
              {o && (
                <>
                  <details>
                    <summary>Print</summary>
                    <div className="ops-actions">
                      <button
                        className="btn small"
                        onClick={() => {
                          setPackVariant(recommendedPack(o, jacketQuote(o, ws.quotes)));
                          setModal("pack-choice");
                        }}
                      >
                        <Printer size={14} />
                        Print sold pack
                      </button>
                      <button className="btn small" onClick={() => setModal("mvr2")}>
                        <FileText size={14} />
                        Print MVR-2
                      </button>
                    </div>
                  </details>
                  {(!closed || (o.status === "sold" && manager) || ws.sales?.some(s => s.opportunity_id === o.id)) && (
                    <details>
                      <summary>Deal status and history</summary>
                      {!closed && (
                        <div className="ops-actions">
                          <button
                            className="btn small success"
                            onClick={() => setModal("sold")}
                          >
                            <CheckCircle2 size={14} />
                            Mark sold
                          </button>
                          <button
                            className="btn small"
                            onClick={() => setModal("lost")}
                          >
                            Mark lost
                          </button>
                        </div>
                      )}
                      <div className="ops-deal-history">
                        {o.status === "sold" && manager && (
                          <button
                            className="btn small ops-danger"
                            onClick={() => {
                              setUnwindReason("");
                              setModal("unwind");
                            }}
                          >
                            Unwind sold deal
                          </button>
                        )}
                        {(ws.sales ?? [])
                          .filter((s) => s.opportunity_id === o.id)
                          .sort((a, b) => b.created_at.localeCompare(a.created_at))
                          .map((s) => (
                            <div key={s.id}>
                              <span>
                                {s.status === "sold" ? "Sold" : "Sold, then unwound"} ·{" "}
                                {s.sold_on}
                                {s.status === "unwound" ? " · " + s.unwind_reason : ""}
                              </span>
                              {manager && (
                                <button
                                  className="btn small"
                                  onClick={() => setRecap(s.id)}
                                >
                                  Deal recap / commissions
                                </button>
                              )}
                            </div>
                          ))}
                      </div>
                    </details>
                  )}
                </>
              )}
            </div>
          </div>
        )}
        {tab === "Follow-up" && (
          <CustomerWorkflows
            ws={ws}
            customerId={customer.id}
            run={run}
            busy={busy}
          />
        )}
        {tab === "Wish list" && (
          <BuyerPreferences
            key={customer.id}
            ws={ws}
            customer={customer}
            run={run}
            busy={busy}
          />
        )}
        {tab === "Service" && (
          <ServiceWorkspace
            key={customer.id}
            ws={ws}
            run={run}
            busy={busy}
            customerId={customer.id}
            opportunityId={o?.id}
          />
        )}
        {tab === "Delivery" && o && (
          <DealDelivery
            key={o.id}
            ws={ws}
            opportunity={o}
            run={run}
            busy={busy}
            demo={demo}
            onRefresh={onRefresh}
          />
        )}
        {tab === "Website" && (
          <WebsiteActivity ws={ws} demo={demo} customerId={customer.id} />
        )}
        {tab === "Facebook" && (
          <FacebookThread
            run={run}
            ws={ws}
            customerId={customer.id}
            busy={busy}
            onRefresh={onRefresh}
          />
        )}
        {(tab === "Texts" || tab === "Emails") && (
          <Communications
            run={run}
            busy={busy}
            onRefresh={onRefresh}
            key={tab}
            ws={ws}
            customer={customer}
            channel={tab === "Texts" ? "sms" : "email"}
            onCompose={setCompose}
          />
        )}
        {tab === "Activity" && (
          <div className="profile-overview-grid">
            <section className="profile-history" aria-label="Recent customer activity">
              <div className="profile-section-heading">
                <div><h3>Recent activity</h3><p>Across all opportunities</p></div>
                <button className="text-btn" onClick={() => openLog("note")}><Plus size={14} />Add note</button>
              </div>
              <div className="timeline">
                {activities.map((a) => (
                  <article key={a.id}>
                    <span className={`timeline-dot ${a.kind}`}>
                      {a.kind === "call" ? (
                        <Phone size={14} />
                      ) : a.kind === "system" ? (
                        <CheckCircle2 size={14} />
                      ) : a.kind === "note" ? (
                        <StickyNote size={14} />
                      ) : (
                        <MessageSquare size={14} />
                      )}
                    </span>
                    <div>
                      <header>
                        <strong>{a.label}</strong>
                        <time>
                          {new Date(a.created_at).toLocaleString("en-US", {
                            timeZone: "America/New_York",
                            month: "short",
                            day: "numeric",
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </time>
                      </header>
                      <p>{a.body}</p>
                      <small>
                        {a.context} · {a.created_by}
                      </small>
                    </div>
                  </article>
                ))}
              </div>
              {!activities.length && (
                <p className="muted-copy">
                  No customer activity yet.
                </p>
              )}
            </section>
            <aside className="profile-rail">
              <CustomerTasks ws={ws} customer={customer} onTask={setTaskAction} />
              {requestedTestDrive && (
                <button
                  className="btn primary small"
                  onClick={() => setAppointmentDialog("new")}
                >
                  Confirm requested test drive
                  {preferredVisit ? " · " + preferredVisit : ""}
                </button>
              )}
              <CustomerAppointments
                ws={ws}
                customer={customer}
                onSchedule={() => setAppointmentDialog("new")}
                onOpen={setAppointmentDialog}
              />
              {o &&
                !closed &&
                ws.activities
                  .filter((a) => a.opportunity_id === o.id && a.repeat_inquiry_id)
                  .map((a) => (
                    <RepeatInquiryReview
                      key={a.id}
                      activity={a}
                      onReviewed={async (id) => {
                        await onRefresh?.();
                        setSelected(id);
                      }}
                    />
                  ))}
            </aside>
          </div>
        )}
        {tab === "Details" && (
          <div className="profile-body">
            {closed && (
              <p className="history-notice">
                Buyer information recorded when this opportunity closed.
              </p>
            )}
            {!!ws.customer_aliases?.some((a) => a.customer_id === customer.id) && (
              <details className="customer-aliases">
                <summary>Merged profile history</summary>
                {ws.customer_aliases
                  .filter((a) => a.customer_id === customer.id)
                  .map((a) => (
                    <p key={a.id}>
                      <strong>{a.name}</strong> ·{" "}
                      {[a.phone, a.email].filter(Boolean).join(" · ") ||
                        "No contact details"}
                    </p>
                  ))}
              </details>
            )}
            {!!ws.opportunities.some((o) => o.co_buyer_id === customer.id) && (
              <section className="co-buyer-relationships">
                <h3>Deals as co-buyer</h3>
                {ws.opportunities
                  .filter((o) => o.co_buyer_id === customer.id)
                  .map((related) => {
                    const buyer = ws.customers.find(
                      (c) => c.id === related.customer_id,
                    );
                    return (
                      buyer && (
                        <button
                          key={related.id}
                          type="button"
                          className="btn small"
                          onClick={() => onOpenCustomer?.(buyer, related.id)}
                        >
                          {related.title} · {buyer.name} · {related.status}
                        </button>
                      )
                    );
                  })}
              </section>
            )}
            <h3>Buyer</h3>
            <dl className="settings-list">
              <dt>Legal name</dt>
              <dd>{fullName(person) || effective.name}</dd>
              <dt>Driver’s license</dt>
              <dd>
                {[person.license_state, person.license_number]
                  .filter(Boolean)
                  .join(" · ") || "Not entered"}
              </dd>
              <dt>Residential address</dt>
              <dd>
                {[
                  person.address1,
                  person.address2,
                  person.city,
                  person.state,
                  person.zip,
                ]
                  .filter(Boolean)
                  .join(", ") || "Not entered"}
              </dd>
              <dt>Mailing address</dt>
              <dd>
                {person.mailing_different
                  ? [
                      person.mailing_address1,
                      person.mailing_address2,
                      person.mailing_city,
                      person.mailing_state,
                      person.mailing_zip,
                    ]
                      .filter(Boolean)
                      .join(", ")
                  : "Same as residence"}
              </dd>
              <dt>Birthday</dt>
              <dd>{effective.birthday || "Not entered"}</dd>
            </dl>
            {co && (
              <>
                <h3>Co-buyer</h3>
                <dl className="settings-list">
                  <dt>Name</dt>
                  <dd>{fullName(co)}</dd>
                  <dt>Driver’s license</dt>
                  <dd>
                    {co.license_state} · {co.license_number}
                  </dd>
                  <dt>Address</dt>
                  <dd>
                    {[co.address1, co.address2, co.city, co.state, co.zip]
                      .filter(Boolean)
                      .join(", ")}
                  </dd>
                  <dt>Contact</dt>
                  <dd>{[co.phone, co.email].filter(Boolean).join(" · ")}</dd>
                </dl>
              </>
            )}
            <h3>Follow-up</h3>
            {visibleTasks(ws)
              .filter(
                (t) =>
                  t.customer_id === customer.id &&
                  (!o || (t.opportunity_id ?? null) === o.id) &&
                  isOpenTask(t),
              )
              .map((t) => (
                <div className="visit-history" key={t.id}>
                  <span>
                    {t.title} · {t.due_date}
                  </span>
                  <button
                    className="btn small"
                    disabled={busy}
                    onClick={() =>
                      run({ type: "complete_task", id: t.id }, "Task completed")
                    }
                  >
                    Complete
                  </button>
                </div>
              ))}
            <h3>Visit history</h3>
            {ws.visits
              .filter(
                (v) =>
                  v.customer_id === customer.id &&
                  (!o || v.opportunity_id === o.id),
              )
              .map((v) => (
                <div className="visit-history" key={v.id}>
                  <span>
                    {new Date(v.arrived_at).toLocaleString("en-US", {
                      timeZone: "America/New_York",
                    })}
                  </span>
                  <Badge
                    value={
                      v.outcome === "sold"
                        ? "sold"
                        : v.departed_at
                          ? "left"
                          : "here"
                    }
                  />
                </div>
              ))}
          </div>
        )}
        {tab === "Insurance" && (
          <div className="profile-body">
            <InsuranceForm
              key={o?.id ?? customer.id}
              customerId={customer.id}
              opportunityId={o?.id ?? null}
              demo={demo}
              vehicleVin={o?.vehicle_details?.vin}
              onRefresh={onRefresh}
              initial={
                closed ? o!.sale_snapshot?.insurance : customer.insurance
              }
              readOnly={closed}
              busy={busy}
              onSave={(insurance) =>
                run(
                  {
                    type: "save_insurance",
                    customer_id: customer.id,
                    insurance,
                  },
                  "Insurance saved",
                )
              }
            />
          </div>
        )}
      </Modal>
      )}
      {modal === "contact" && (
        <Modal title="Contact customer" subtitle={customer.name} onClose={() => setModal(null)}>
          <div className="modal-form">
            <button className="btn" onClick={() => {
              setModal(null);
              setCompose({channel: "sms", opportunity_id: o?.id ?? null});
            }}><MessageSquare size={15} />Compose text</button>
            <button className="btn" onClick={() => {
              setModal(null);
              setCompose({channel: "email", opportunity_id: o?.id ?? null});
            }}><Mail size={15} />Compose email</button>
            <button className="text-btn" onClick={() => openLog("email")}>Log outside communication</button>
          </div>
        </Modal>
      )}
      {modal === "activity-log" && (
        <Modal
          className="profile-log-modal"
          title={kind === "call" ? "Log call" : kind === "note" ? "Add note" : "Log outside communication"}
          subtitle={customer.name}
          onClose={() => setModal(null)}
        >
          <form
            className="note-composer"
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                (
                  await run(
                    {
                      type: "add_activity",
                      customer_id: customer.id,
                      opportunity_id: o?.id ?? null,
                      kind,
                      body:
                        kind === "call" ? callNote(callOutcome, note) : note,
                    },
                    kind === "note" ? "Note added" : "Communication logged",
                  )
                ).ok
              ) {
                setNote("");
                setModal(null);
              }
            }}
          >
            <div className="composer-header">
              <label htmlFor="profile-note">
                {o
                  ? `Add to ${o.title}`
                  : "Add a customer note or conversation"}
              </label>
              <select
                aria-label="Activity type"
                value={kind}
                onChange={(e) => setKind(e.target.value as typeof kind)}
              >
                <option value="note">Note</option>
                <option value="call">Call log</option>
                <option value="email">Email log</option>
                <option value="sms">Text message log</option>
              </select>
            </div>
            {kind === "call" && (
              <label>
                Call outcome
                <select
                  value={callOutcome}
                  onChange={(e) =>
                    setCallOutcome(e.target.value as CallOutcome)
                  }
                >
                  {callOutcomes.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
            )}
            {(kind === "email" || kind === "sms") && (
              <p className="fine-print">
                Log a message sent outside the CRM. Open the customer’s
                message thread to compose a new one.
              </p>
            )}
            <textarea
              id="profile-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={8000}
              placeholder={
                kind === "note"
                  ? "Remember a detail or capture the next step…"
                  : "Direction, outcome, and conversation details…"
              }
              required
            />
            <div>
              <span>
                {o
                  ? "Saved to this opportunity"
                  : "Saved to the customer, outside an opportunity"}
              </span>
              <button
                className="btn primary small"
                disabled={busy || !note.trim()}
              >
                {kind === "note" ? "Add note" : "Save communication log"}
              </button>
            </div>
          </form>
          {error && <p className="form-error" role="alert">{error}</p>}
        </Modal>
      )}
      {modal === "signing-documents" && o && hasDesk && (
        <DeskSigningDocuments ws={ws} customer={customer} opportunity={o} demo={demo} busy={busy} run={run} onClose={() => setModal(null)} />
      )}
      {appointmentDialog && (
        <AppointmentDialog
          key={appointmentDialog === "new" ? "new" : appointmentDialog.id}
          ws={ws}
          customer={customer}
          opportunityId={o?.id ?? null}
          requestedVisit={
            requestedTestDrive
              ? [
                  o?.vehicle_interest,
                  preferredVisit && "Customer requested: " + preferredVisit,
                ]
                  .filter(Boolean)
                  .join(" · ")
              : undefined
          }
          existing={appointmentDialog === "new" ? undefined : appointmentDialog}
          busy={busy}
          error={error}
          run={run}
          onClose={() => setAppointmentDialog(null)}
        />
      )}
      {modal === "task" && (
        <Modal
          title="Add follow-up task"
          subtitle={o ? o.title : "General customer task"}
          onClose={() => setModal(null)}
        >
          <form
            className="modal-form"
            onSubmit={async (e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              if (
                (
                  await run(
                    {
                      type: "create_task",
                      channel: String(data.get("channel") || "call") as "call",
                      ...(manager
                        ? {
                            assigned_to:
                              String(data.get("assigned_to")) || null,
                          }
                        : {}),
                      customer_id: customer.id,
                      opportunity_id: o?.id ?? null,
                      title: String(data.get("title")),
                      due_date: String(data.get("date")),
                      kind: "task",
                    },
                    "Task added",
                  )
                ).ok
              )
                setModal(null);
            }}
          >
            <label>
              Follow-up action
              <select name="channel" defaultValue="call">
                <option value="call">Call</option>
                <option value="sms">Text message</option>
                <option value="email">Email</option>
                <option value="task">General task</option>
              </select>
            </label>
            <label>
              Task
              <input name="title" required minLength={2} maxLength={250} />
            </label>
            <label>
              Due date
              <input name="date" type="date" required defaultValue={dayKey()} />
            </label>
            {manager && (
              <label>
                Assigned to
                <select name="assigned_to" defaultValue={assigned ?? ""}>
                  <option value="">Unassigned · manager queue</option>
                  {ws.staff
                    .filter((m) => m.active)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <button className="btn primary" disabled={busy}>
              Add task
            </button>
          </form>
        </Modal>
      )}
      {compose && (
        <MessageComposer
          onRefresh={onRefresh}
          key={compose.draft?.id ?? (compose.quote?.id ?? "") + compose.channel}
          ws={ws}
          customer={customer}
          compose={compose}
          run={run}
          busy={busy}
          onClose={() => setCompose(null)}
        />
      )}
      {taskAction && (
        <TaskAction
          ws={ws}
          customer={customer}
          task={taskAction}
          run={run}
          busy={busy}
          onCompose={setCompose}
          onClose={() => setTaskAction(null)}
        />
      )}
      {recap && manager && (
        <DealRecap
          ws={ws}
          saleId={recap}
          run={run}
          busy={busy}
          onClose={() => setRecap(null)}
        />
      )}
      {modal === "unwind" && o && (
        <Modal
          title="Unwind sold deal"
          subtitle={o.title}
          onClose={() => setModal(null)}
        >
          <form
            className="modal-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                (
                  await run(
                    {
                      type: "unwind_sale",
                      opportunity_id: o.id,
                      reason: unwindReason,
                    },
                    "Deal unwound · vehicle returned to inventory",
                  )
                ).ok
              ) {
                setModal(null);
                goTo("Activity");
              }
            }}
          >
            <p>
              This reopens the opportunity, returns the sold vehicle to
              inventory, and cancels its remaining sold follow-ups. The original
              sale and paperwork stay in history. Its trade is returned unless
              it is already committed to another deal or sold wholesale.
            </p>
            <p>
              Original commissions remain recorded; paid amounts appear as
              recovery balances. Confirm that the vehicle and trade can be
              returned before proceeding.
            </p>
            <label>
              Reason
              <textarea
                required
                minLength={3}
                maxLength={2000}
                value={unwindReason}
                onChange={(e) => setUnwindReason(e.target.value)}
                placeholder="Financing fell through, marked sold by mistake…"
              />
            </label>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <button className="btn primary" disabled={busy}>
              Confirm unwind
            </button>
          </form>
        </Modal>
      )}
      {modal === "customer" && (
        <Modal
          title="Edit customer"
          subtitle="Contact details, identification, and co-buyer."
          wide
          onClose={() => setModal(null)}
        >
          <CustomerForm
            demo={demo}
            onComplete={() => setModal(null)}
            ws={ws}
            existing={customer}
            busy={busy}
            error={error}
            submit={async (data) => {
              return await run(
                {
                  type: "update_customer",
                  id: customer.id,
                  customer: data,
                },
                "Customer updated",
              );
            }}
          />
        </Modal>
      )}
      {modal === "merge" && manager && (
        <MergeCustomers
          ws={ws}
          customer={customer}
          busy={busy}
          error={error}
          run={run}
          onClose={() => setModal(null)}
        />
      )}
      {modal === "co-buyer" && o && !closed && (
        <CoBuyerDialog
          ws={ws}
          opportunity={o}
          busy={busy}
          error={error}
          run={run}
          onClose={() => setModal(null)}
        />
      )}
      {(modal === "new-opportunity" ||
        modal === "edit-opportunity" ||
        ((modal === "edit-vehicle" || modal === "edit-trade") &&
          o &&
          !closed)) && (
        <Modal
          title={
            modal === "new-opportunity"
              ? "New opportunity"
              : modal === "edit-vehicle"
                ? "Vehicle of interest"
                : modal === "edit-trade"
                  ? "Trade-in details"
                  : "Edit opportunity"
          }
          subtitle={
            modal === "edit-vehicle" || modal === "edit-trade"
              ? o?.title
              : "Vehicle, trade, and stage for this purchase."
          }
          wide={modal === "new-opportunity" || modal === "edit-opportunity"}
          onClose={() => setModal(null)}
        >
          <OpportunityForm
            showCosts={canDesk(ws.member.role)}
            key={`${modal}:${o?.id ?? "new"}`}
            existing={modal !== "new-opportunity" ? (o ?? null) : null}
            section={
              modal === "edit-vehicle"
                ? "vehicle"
                : modal === "edit-trade"
                  ? "trade"
                  : "all"
            }
            staff={ws.staff}
            manager={manager}
            defaultAssignee={
              manager ? (customer.assigned_to ?? me ?? null) : (me ?? null)
            }
            inventory={ws.inventory}
            demo={demo}
            busy={busy}
            error={error}
            submit={async (data) => {
              const result = await run(
                modal !== "new-opportunity" && o
                  ? {
                      type: "update_opportunity",
                      id: o.id,
                      opportunity: data,
                    }
                  : {
                      type: "create_opportunity",
                      customer_id: customer.id,
                      opportunity: data,
                    },
                modal === "edit-vehicle"
                  ? "Vehicle of interest updated"
                  : modal === "edit-trade"
                    ? "Trade-in updated"
                    : "Opportunity saved",
              );
              if (result.ok) {
                if (result.id) setSelected(result.id);
                if (modal === "new-opportunity" || modal === "edit-opportunity")
                  goTo(canDesk(ws.member.role) ? "Desking" : "Activity", false, result.id ?? o?.id ?? null);
                setModal(null);
              }
            }}
          />
        </Modal>
      )}
      {modal === "sold" && o && (
        <SaleReview
          demo={demo}
          ws={ws}
          opportunity={o}
          busy={busy}
          error={error}
          run={run}
          onClose={() => setModal(null)}
        />
      )}
      {modal === "lost" && o && (
        <Modal
          title="Close this opportunity as lost"
          subtitle={o.title}
          onClose={() => setModal(null)}
        >
          <form
            className="modal-form"
            onSubmit={async (event) => {
              event.preventDefault();
              if (
                (
                  await run(
                    {
                      type: "close_opportunity",
                      id: o.id,
                      outcome: "lost",
                      reason,
                    },
                    "Opportunity closed as lost.",
                  )
                ).ok
              ) {
                setReason("");
                setModal(null);
              }
            }}
          >
            <label>
              Reason / notes
              <textarea
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={2000}
              />
            </label>
            {error && <p className="form-error">{error}</p>}
            <button className="btn primary" disabled={busy}>
              Confirm lost opportunity
            </button>
          </form>
        </Modal>
      )}
      {modal === "pack-choice" && o && (
        <Modal
          title="Review sold pack"
          subtitle={
            packVariant === "with-trade"
              ? "The recorded trade calls for the 16-form packet."
              : "This deal has no recorded trade. The standard packet has 12 forms."
          }
          onClose={() => setModal(null)}
        >
          <div className="sold-pack-choices">
            <button
              onClick={() => {
                setPackVariant("without-trade");
                setModal("pack");
              }}
            >
              <strong>
                Sold without trade
                {packVariant === "without-trade" ? " · Recommended" : ""}
              </strong>
              <span>12 forms · No trade payoff sheet.</span>
            </button>
            <button
              onClick={() => {
                setPackVariant("with-trade");
                setModal("pack");
              }}
            >
              <strong>
                Sold with trade
                {packVariant === "with-trade" ? " · Recommended" : ""}
              </strong>
              <span>
                16 forms · Includes payoff and a separate MVR-180, MVR-181, and
                MVR-63 for the trade-in.
              </span>
            </button>
          </div>
        </Modal>
      )}
      {(modal === "pack" || modal === "mvr2") && o && (
        <SoldPack
          workspace={ws}
          customer={customer}
          opportunity={o}
          mode={modal === "mvr2" ? "mvr2" : "pack"}
          variant={packVariant}
          demo={demo}
          busy={busy}
          run={run}
          onClose={() => setModal(null)}
        />
      )}
    </>
  );
}
