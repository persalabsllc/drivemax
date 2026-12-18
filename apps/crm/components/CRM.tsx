"use client";
import {
  type Workspace,
  type Customer,
  type Task,
  type Quote,
  type PrintableQuote,
  type QuoteValues,
  type Command,
  opportunityOpen,
  opportunityCustomer,
  dayKey,
  addDays,
  addMonths,
  isOpenTask,
  canManage,
  myStaffId,
  visibleTasks,
  money,
  fullMoney,
  quoteMath,
  defaultQuote,
  demoCommand,
} from "../lib/model";
import { VisitCheckout } from "./VisitCheckout";
import { getWorkspaceUpdate, workspaceSave } from "../lib/workspace-client";
import { canDesk, canAccessView, roleLabel } from "../lib/permissions";
import { CustomerGallery } from "./CustomerGallery";
import { WebsiteActivity } from "./WebsiteActivity";
import { WebsiteChatInbox } from "./WebsiteChatInbox";
import { restrictWorkspace } from "../lib/workspace-permissions";
import { ManagementReports } from "./ManagementReports";
import { ServiceWorkspace } from "./ServiceWorkspace";
import { ProtectionWorkspace } from "./ProtectionWorkspace";
import { MoneyOwed } from "./MoneyOwed";
import { useState, useEffect, useMemo, useRef } from "react";
import { visibleQueueAlerts } from "../lib/today-queue";
import { WorkspaceSettings } from "./WorkspaceSettings";
import { readSettingsSection, type SettingsSection } from "../lib/settings-sections";
import { WorkspaceSearch } from "./WorkspaceSearch";
import { readProfileTab, readView, soldThisMonth, viewKeys, type WorkspaceView as View, type ProfileTab, type SearchHit } from "../lib/workspace-navigation";
import { WorkToday } from "./WorkToday";
import { TitleClerk } from "./TitleClerk";
import { seedTitleClerk } from "../lib/title-clerk-demo";
import { DocumentVault } from "./DocumentVault";
import { Appraisals } from "./Appraisals";
import { OverviewFunnel } from "./OverviewFunnel";
import { BuyerMatches } from "./BuyerMatches";
import { InventoryPreparation } from "./InventoryPreparation";
import { SalesReports } from "./SalesReports";
import {
  Camera,
  FolderLock,
  LayoutDashboard,
  Users,
  DoorOpen,
  CalendarDays,
  FileText,
  Car,
  MessageSquare,
  Settings,
  Plus,
  ChevronRight,
  ChevronLeft,
  ArrowUpRight,
  ArrowRight,
  Clock,
  Check,
  Phone,
  Mail,
  StickyNote,
  LogOut,
  CheckCircle2,
  Printer,
  Menu,
  X,
  ShieldCheck,
  CalendarCheck,
  Gift,
  Target,
  TrendingUp,
  RefreshCw,
  Calculator,
  CreditCard,
  BookOpen,
} from "lucide-react";

import { Avatar, Badge, Modal, Empty, SectionTitle } from "./ui";
import { CustomerProfile } from "./CustomerProfile";
import { CustomerForm } from "./CustomerForm";
import { InventoryView, InventoryForm } from "./Inventory";
import { Desking } from "./Desking";
import { WorkingDeskDrafts } from "./WorkingDeskDrafts";
import { QuickQuote } from "./QuickQuote";
import { PriceQuotePrint } from "./PriceQuotePrint";
import { ConversationsInbox } from "./ConversationsInbox";
import {
  AppointmentDialog,
  AppointmentOverview,
  AppointmentRow,
} from "./Appointments";
import {
  appointmentsForRange,
  appointmentLocalParts,
  appointmentKinds,
  appointmentTime,
  type Appointment,
} from "../lib/appointments";
import { useAttention } from "./Attention";
import { AttentionBell } from "./AttentionBell";
import type { AttentionItem } from "../lib/attention";
import { TaskAction, MessageComposer, type Compose } from "./Communications";
import { CustomerSearch } from "./CustomerSearch";
import { Accounting } from "./Accounting";
import { Payments } from "./Payments";
import { CollectionsWorkspace } from "./CollectionsWorkspace";
import { TradeIntake } from "./TradeIntake";
import { seedSalesWorkspace } from "../lib/sales-work-demo";
import { seedOperations } from "../lib/operations-demo";
import { Showroom, visitStatus } from "./Showroom";
import { showroomVisitContext } from "../lib/showroom";
import { type InventoryVehicle, vehicleName } from "../lib/vehicles";
import { signOut } from "../app/login/actions";

const navGroups = [
  { name: "Sales", items: [["Customers", Users], ["Conversations", MessageSquare], ["Website chat", MessageSquare], ["Showroom", DoorOpen], ["Planner", CalendarDays], ["Desking", FileText]] },
  { name: "Inventory", items: [["Inventory", Car], ["Appraisals", Calculator], ["Trade-ins", RefreshCw]] },
  { name: "Business office", items: [["Money owed", Calculator], ["Payments", CreditCard], ["Collections", BookOpen], ["Accounting", TrendingUp], ["Title Clerk", ShieldCheck], ["Document Vault", FolderLock], ["F&I Products", ShieldCheck], ["Service", Car]] },
  { name: "Reports", items: [["Sales reports", Target], ["Management reports", LayoutDashboard], ["Website activity", TrendingUp], ["Customer gallery", Camera]] },
] as const;
const recordParam: Partial<Record<View,string>> = {Workspace:"section","Money owed":"opportunity",Payments:"payment",Inventory:"stock","Title Clerk":"case",Service:"order","Website chat":"thread"};
const routeFields = ["view", "section", "customer", "opportunity", "tab", "desk", "case", "stock", "order", "thread", "payment", "focus", "owner", "stage", "list"];
const time = (d: string) =>
  new Date(d).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/New_York",
  });
const dateLabel = (d: string) =>
  new Date(d + "T12:00:00Z").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
const taskLabel = (t: Task) => t.kind.replaceAll("_", " ");
export default function CRM({
  initial,
  demo,
}: {
  initial: Workspace;
  demo: boolean;
}) {
  const [ws, setWs] = useState(() =>
      demo
        ? restrictWorkspace(
            seedTitleClerk(seedSalesWorkspace(seedOperations(initial))),
          )
        : initial,
    ),
    [serviceId, setServiceId] = useState<string | undefined>(undefined),
    [view, setView] = useState<View>("Overview"),
    [chatId, setChatId] = useState<string | undefined>(),
    [recordId, setRecordId] = useState<string | undefined>(),
    [routeVersion,setRouteVersion]=useState(0),
    [todayFilter, setTodayFilter] = useState("all"),
    [todayScope, setTodayScope] = useState("all"),
    [drill, setDrill] = useState(""),
    [profileVersion, setProfileVersion] = useState(0),
    [stage, setStage] = useState("all"),
    [selected, setSelected] = useState<string | null>(null),
    [selectedOpp, setSelectedOpp] = useState<string | null>(),
    [profileNewOpportunity, setProfileNewOpportunity] = useState(false),
    [profileTab, setProfileTab] = useState<ProfileTab>("Activity"),
    [appointmentDialog, setAppointmentDialog] = useState<
      Appointment | "new" | null
    >(null),
    [modal, setModal] = useState<
      "customer" | "task" | "call" | "inventory" | null
    >(null),
    [edit, setEdit] = useState<Customer | null>(null),
    [busy, setBusy] = useState(false),
    [toast, setToast] = useState(""),
    [error, setError] = useState(""),
    [note, setNote] = useState(""),
    [taskScope, setTaskScope] = useState("all"),
    [planDate, setPlanDate] = useState(dayKey()),
    [planMode, setPlanMode] = useState<"Day" | "Week" | "Month">("Week"),
    [mobileNav, setMobileNav] = useState(false),
    [quickQuoteOpen, setQuickQuoteOpen] = useState(false),
    [printData, setPrintData] = useState<{
      customer: Customer | null;
      quote?: PrintableQuote;
      pack?: boolean;
    } | null>(null);
  const [inventoryEdit, setInventoryEdit] = useState<InventoryVehicle | null>(
    null,
  );
  const alerts = useAttention(ws, demo, busy);
  const bellFeed = useMemo(() => visibleQueueAlerts(ws, alerts.feed), [ws, alerts.feed]);
  const sidebar=useRef<HTMLElement>(null), menuButton=useRef<HTMLButtonElement>(null);
  const [smallScreen,setSmallScreen]=useState(false);
  useEffect(()=>{
    const screen=window.matchMedia("(max-width:760px)");
    const sync=()=>{setSmallScreen(screen.matches);if(!screen.matches)setMobileNav(false);};
    sync(); screen.addEventListener("change",sync);
    return ()=>screen.removeEventListener("change",sync);
  },[]);
  useEffect(()=>{
    if(!mobileNav || !smallScreen) return;
    const focusable=()=>Array.from(sidebar.current?.querySelectorAll<HTMLElement>("button:not([disabled]), a[href]") ?? []).filter(el=>el.getClientRects().length);
    focusable()[0]?.focus();
    function keys(e:KeyboardEvent){
      if(e.key==="Escape"){e.preventDefault();setMobileNav(false);}
      if(e.key==="Tab"){
        const els=focusable(),first=els[0],last=els.at(-1);
        if(e.shiftKey && document.activeElement===first){e.preventDefault();last?.focus();}
        else if(!e.shiftKey && document.activeElement===last){e.preventDefault();first?.focus();}
      }
    }
    document.addEventListener("keydown",keys);return ()=>{document.removeEventListener("keydown",keys);menuButton.current?.focus();};
  },[mobileNav,smallScreen]);
  const [deskPencilFocus] = useState(() => new Map<string, { proposal: string; history: string }>());
  const workspaceRef = useRef(ws);
  const settingsGuard = useRef<(() => boolean) | null>(null);
  const lastRoute = useRef<{url: string; position: number; state: History["state"]} | null>(null);
  useEffect(() => { workspaceRef.current = ws; }, [ws]);
  useEffect(() => {
    function restore() {
      const data = workspaceRef.current, params = new URLSearchParams(window.location.search);
      const v = readView(params.get("view"), data.member.role), key = recordParam[v], id = key ? params.get(key) ?? undefined : undefined;
      const previous = lastRoute.current;
      const position = window.history.state?.crmPosition ?? 0;
      if (previous && settingsGuard.current) {
        const before = new URL(previous.url);
        const leavingSettings = v !== "Workspace" || readSettingsSection(before.searchParams.get("section"), data.member.role) !== readSettingsSection(id, data.member.role);
        if (leavingSettings && !settingsGuard.current()) {
          if (position !== previous.position) window.history.go(previous.position - position);
          else window.history.replaceState(previous.state, "", previous.url);
          return;
        }
      }
      if (v === "Workspace" && id && readSettingsSection(id, data.member.role) !== id) {
        params.delete("section");
        const url = new URL(window.location.href);
        url.search = params.toString();
        window.history.replaceState(window.history.state, "", url);
      }
      lastRoute.current = {url: window.location.href, position, state: window.history.state};
      setView(v); setRecordId(id); setRouteVersion(n=>n+1); setServiceId(v === "Service" ? id : undefined); setChatId(v === "Website chat" ? id : undefined);
      setDrill(v === "Overview" ? params.get("list") ?? "" : "");
      setStage(params.get("stage") ?? "all");
      setTodayFilter(params.get("focus") ?? "all"); setTodayScope(params.get("owner") ?? "all");
      const customerId = params.get("customer"), hasCustomer = data.customers.some(c => c.id === customerId);
      setSelected(hasCustomer ? customerId : null);
      const opportunity = params.get("opportunity");
      const customerDeals = hasCustomer ? data.opportunities.filter(o => o.customer_id === customerId) : [];
      let resolvedOpportunity = customerDeals.find(o => o.id === opportunity)?.id ?? null;
      const tab = readProfileTab(params.get("tab"), data.member.role);
      if (tab === "Desking" && !opportunity) {
        const deals = customerDeals.sort((a, b) => b.created_at.localeCompare(a.created_at));
        resolvedOpportunity = (deals.find(opportunityOpen) ?? deals[0])?.id ?? null;
      }
      setSelectedOpp(opportunity === "general" ? null : resolvedOpportunity ?? undefined);
      const safeTab = tab === "Desking" && !resolvedOpportunity ? "Activity" : tab;
      setProfileTab(safeTab);
      if (params.get("tab")?.toLowerCase() === "desking") {
        if (resolvedOpportunity) params.set("opportunity", resolvedOpportunity); else params.delete("opportunity");
        if (safeTab !== "Desking") { params.delete("tab"); params.delete("desk"); }
        const url = new URL(window.location.href);
        url.search = params.toString();
        if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
      }
      setProfileNewOpportunity(false);
      setProfileVersion(n=>n+1); setQuickQuoteOpen(false); setMobileNav(false); setModal(null);
      setAppointmentDialog(null); setAttentionTask(null); setAttentionCompose(null); setPrintData(null);
    }
    restore(); window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const reportingInProgress = ws.report_runs?.some(run => run.state === "pending" || run.state === "running");
  useEffect(() => {
    if (
      demo ||
      busy ||
      selected ||
      (view !== "Overview" &&
        view !== "Management reports")
    )
      return;
    let canceled = false;
    let loading = false;
    const refreshQuietly = async () => {
      if (loading || document.visibilityState !== "visible") return;
      loading = true;
      try {
        const update = await getWorkspaceUpdate(view === "Management reports" ? "reports" : "all", ws);
        if (!canceled) setWs(previous => update.full ?? {...previous, ...update.patch});
      } catch {
        /* Header refresh remains available. */
      } finally { loading = false; }
    };
    const timer = setInterval(
      refreshQuietly,
      view === "Management reports" && reportingInProgress ? 5000 : 60000,
    );
    window.addEventListener("focus", refreshQuietly);
    return () => {
      canceled = true;
      clearInterval(timer);
      window.removeEventListener("focus", refreshQuietly);
    };
  }, [demo, busy, selected, view, reportingInProgress]);
  const [attentionTask, setAttentionTask] = useState<Task | null>(null);
  const [attentionCompose, setAttentionCompose] = useState<{
    customer: Customer;
    compose: Compose;
  } | null>(null);
  const today = dayKey(),
    customer = ws.customers.find((c) => c.id === selected),
    attentionCustomer = attentionTask && ws.customers.find((c) => c.id === attentionTask.customer_id),
    openTasks = visibleTasks(ws)
      .filter(isOpenTask)
      .filter(
        (t) =>
          view !== "Planner" ||
          !canManage(ws.member.role) ||
          taskScope === "all" ||
          (taskScope === "unassigned"
            ? !t.assigned_to
            : t.assigned_to === taskScope),
      ),
    todayVisits = ws.visits.filter((v) => dayKey(v.arrived_at) === today),
    overdue = openTasks.filter((t) => t.due_date < today),
    dueTasks = openTasks.filter((t) => t.due_date <= today),
    activeCustomerIds = new Set(ws.opportunities.filter(o=>opportunityOpen(o) && (canManage(ws.member.role) || o.assigned_to===myStaffId(ws))).map(o=>o.customer_id)),
    openCustomers = ws.customers.filter(c=>activeCustomerIds.has(c.id)),
    soldMonth = soldThisMonth(ws,today),
    active = ws.visits.filter((v) => !v.departed_at);
  const plannedAppointments = appointmentsForRange(
    ws.appointments ?? [],
    "2000-01-01",
    "9999-12-31",
    canManage(ws.member.role) ? taskScope : (myStaffId(ws) ?? ""),
  );
  const findCustomer = (id: string | null) =>
    ws.customers.find((c) => c.id === id);
  function writeRoute(
    params: URLSearchParams,
    replace = false,
    profileEntry = false,
    deskState: {crmDeskEntry?: boolean; crmDeskTrigger?: "pencil" | "menu"} = {},
  ) {
    const url = new URL(window.location.href); url.search = params.toString();
    if (url.href === window.location.href) return;
    const position = (window.history.state?.crmPosition ?? 0) + (replace ? 0 : 1);
    const state = {crmProfileEntry:profileEntry, crmPosition:position, ...deskState};
    if (replace) window.history.replaceState(state, "", url); else window.history.pushState(state, "", url);
    lastRoute.current = {url: url.href, position, state};
  }
  function navigate(v:View,id?:string) {
    if (!canAccessView(ws.member.role,v)) return;
    if (view === "Workspace" && (v === "Workspace" || settingsGuard.current?.() === false)) return;
    const params = new URLSearchParams(window.location.search);
    for(const key of routeFields) params.delete(key);
    params.set("view",viewKeys[v]); const key=recordParam[v]; if(key && id) params.set(key,id);
    if(v==="Overview"){ if(todayFilter!=="all") params.set("focus",todayFilter); if(todayScope!=="all") params.set("owner",todayScope); }
    writeRoute(params); setView(v); setRecordId(id); setRouteVersion(n=>n+1);
    setServiceId(v==="Service"?id:undefined); setChatId(v==="Website chat"?id:undefined);
    setQuickQuoteOpen(false); setPrintData(null); setSelected(null); setStage("all"); setDrill(""); setMobileNav(false);
    window.scrollTo({top:0});
  }
  function changeSettings(section: SettingsSection) {
    if (settingsGuard.current?.() === false) return;
    const params = new URLSearchParams(window.location.search);
    params.set("view", "settings");
    params.set("section", section);
    writeRoute(params);
    setRecordId(section);
    setError("");
  }
  function recordSelection(view:View,id:string|null) {
    const key=recordParam[view]; if(!key) return;
    const params=new URLSearchParams(window.location.search); params.set("view",viewKeys[view]);
    if(id) params.set(key,id); else params.delete(key);
    writeRoute(params,!id);
  }
  function changeQueue(filter:string,scope:string) {
    setTodayFilter(filter); setTodayScope(scope);
    const params=new URLSearchParams(window.location.search);
    if(filter==="all") params.delete("focus"); else params.set("focus",filter);
    if(scope==="all") params.delete("owner"); else params.set("owner",scope);
    writeRoute(params,true);
  }
  function openDrill(list:string) {
    setDrill(list); const params=new URLSearchParams(window.location.search);
    if(list) params.set("list",list); else params.delete("list");
    writeRoute(params,!list);
  }
  function profileRoute(id: string, opportunityId: string | null, tab: ProfileTab, replace = false, deskMenu = false) {
    const params = new URLSearchParams(window.location.search);
    const fromProfile = replace && tab === "Desking" && params.get("tab") !== "desking" && params.get("customer") === id;
    const previous = window.history.state;
    params.set("customer", id);
    if (opportunityId) params.set("opportunity", opportunityId);
    else if (replace) params.set("opportunity", "general");
    else params.delete("opportunity");

    if (fromProfile) {
      // Keep the exact deal and launcher on the entry that browser Back restores.
      window.history.replaceState(
        {...previous, crmDeskTrigger: deskMenu ? "menu" : "pencil"},
        "",
        window.location.pathname + "?" + params.toString() + window.location.hash,
      );
    }
    if (tab === "Activity") params.delete("tab"); else params.set("tab", tab.toLowerCase());
    if (tab === "Desking" && deskMenu) params.set("desk", "fi-menu"); else params.delete("desk");
    writeRoute(
      params,
      replace && !fromProfile,
      replace && !fromProfile ? Boolean(previous?.crmProfileEntry) : true,
      {crmDeskEntry: fromProfile || (replace && tab === "Desking" && Boolean(previous?.crmDeskEntry))},
    );
  }
  function backToCustomer(id: string, opportunityId: string) {
    if (window.history.state?.crmDeskEntry) {
      window.history.back();
      return;
    }
    // A saved proposal or a bookmarked desk may have no customer entry behind it.
    profileRoute(id, opportunityId, "Activity", true);
    setSelectedOpp(opportunityId);
    setProfileTab("Activity");
    setProfileVersion(version => version + 1);
  }
  function openCustomerId(id:string, opportunityId:string|null=null, tab:ProfileTab="Activity") {
    const safeTab=readProfileTab(tab,ws.member.role);
    profileRoute(id,opportunityId,safeTab);
    setProfileNewOpportunity(false); setSelectedOpp(opportunityId ?? undefined); setSelected(id);
    setProfileTab(safeTab); setProfileVersion(n=>n+1); setNote(""); setError("");
  }
  function openCustomer(c:Customer, opportunityId:string|null=null, tab:ProfileTab="Activity") {
    openCustomerId(c.id,opportunityId,tab);
  }
  function closeCustomer() {
    if(window.history.state?.crmProfileEntry) { window.history.back(); return; }
    const params=new URLSearchParams(window.location.search); params.delete("customer"); params.delete("opportunity"); params.delete("tab"); params.delete("desk");
    writeRoute(params,true); setSelected(null);
  }
  function openHit(hit:SearchHit) {
    if(hit.kind==="Vehicle") return navigate("Inventory",hit.id);
    if(hit.kind==="Title") return navigate("Title Clerk",hit.id);
    openCustomerId(hit.customer ?? hit.id, hit.customer ? hit.id : null);
  }
  async function run(command: Command, message = "Saved") {
    setBusy(true);
    setError("");
    try {
      let id: string | undefined;
      let revision: number | undefined;
      let opportunityId: string | undefined;
      if (demo) {
        const next = restrictWorkspace(demoCommand(ws, command));
        setWs(next);
        if (
          command.type === "issue_protection" ||
          command.type === "issue_protection_batch"
        )
          id = command.id;
        if (command.type === "create_customer") id = next.customers[0].id;
        if (command.type === "merge_customers") id = command.target_id;
        if (command.type === "set_co_buyer") id = command.opportunity_id;
        if (
          command.type === "convert_quick_quote" ||
          command.type === "convert_quick_quote_existing"
        ) {
          const conversion = next.quick_quote_conversions?.[command.id];
          id = conversion?.customer_id;
          opportunityId = conversion?.opportunity_id;
        }
        if (command.type === "save_quote")
          id = next.quotes.find(q => q.opportunity_id === command.opportunity_id)?.id;
        if (command.type === "create_opportunity")
          id = next.opportunities[0].id;
        if (
          command.type === "update_opportunity" ||
          command.type === "close_opportunity"
        )
          id = command.id;
        if (command.type === "save_inventory")
          id = command.id ?? next.inventory[0].id;
      } else {
        const result = await workspaceSave(command, ws);
        id = result.id;
        opportunityId = result.opportunityId;
        try {
          const update = await getWorkspaceUpdate(result.refresh, ws);
          setWs(previous => update.full ?? {...previous, ...update.patch});
          if (command.type === "save_message")
            revision = (update.full ?? update.patch)?.messages?.find(m => m.id === id)?.revision;
        } catch {
          setError("Saved. Refresh to see the updated records.");
        }
      }
      setToast(message);
      setTimeout(() => setToast(""), 4000);
      return { ok: true, id, revision, opportunityId };
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not save. Please try again.",
      );
      return {
        ok: false,
        error:
          e instanceof Error ? e.message : "Could not save. Please try again.",
      };
    } finally {
      setBusy(false);
    }
  }
  async function changeQueueDismissal(key: string, dismissed: boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (!demo) {
        const response = await fetch("/api/attention", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ key, dismissed }),
        });
        if (!response.ok || !(await response.json()).ok) {
          setError(response.status === 401
            ? "Sign in again to update your queue."
            : "Could not update your queue. Please try again.");
          return;
        }
      }
      setWs((previous) => {
        const keys = new Set(previous.queue_dismissals);
        if (dismissed) keys.add(key);
        else keys.delete(key);
        return { ...previous, attention: alerts.feed, queue_dismissals: [...keys] };
      });
      setToast(dismissed ? "Dismissed from your queue" : "Restored to your queue");
      setTimeout(() => setToast(""), 3500);
    } catch {
      setError("Could not confirm the queue change. Refresh or try again.");
    } finally {
      setBusy(false);
    }
  }
  async function openAttention(item: AttentionItem) {
    if (item.kind === "chat") {
      navigate("Website chat",item.id);
      return;
    }
    setBusy(true);
    setError("");
    try {
      let current = ws;
      if (!demo) {
        const response = await fetch("/api/workspace", { cache: "no-store" });
        if (!response.ok)
          throw Error(
            "Could not load the latest customer activity. Refresh and try again.",
          );
        current = await response.json();
        setWs(current);
      }
      if (item.kind === "task") {
        const task = current.tasks.find(
          (t) => t.id === item.id && isOpenTask(t),
        );
        if (task) setAttentionTask(task);
        return;
      }
      const c = current.customers.find((c) => c.id === item.customer_id);
      if (c) {
        openCustomer(c, item.opportunity_id,
          item.channel === "email"
            ? "Emails"
            : item.channel === "sms"
              ? "Texts"
              : item.channel === "facebook"
                ? "Facebook"
                : "Activity",
        );
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function refresh() {
    if (demo) {
      setToast("Demo workspace · sample information");
      return;
    }
    setBusy(true);
    try {
      const r = await fetch("/api/workspace", { cache: "no-store" });
      if (!r.ok)
        throw Error(
          "Could not refresh. Please sign in again if your session expired.",
        );
      setWs(await r.json());
      setToast("Workspace refreshed");
      setTimeout(() => setToast(""), 3000);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function exportData() {
    if (ws.member.role !== "owner") return;
    try {
      let blob: Blob;
      if (demo) blob = new Blob([JSON.stringify(ws,null,2)],{type:"application/json"});
      else {
        const result = await fetch("/api/workspace/export", {method:"POST"});
        if (!result.ok) throw Error("Export unavailable. Refresh and check your account access.");
        blob = await result.blob();
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `drive-max-crm-${today}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url),1000);
    } catch (cause) { setError((cause as Error).message); }
  }
  function print(
    customer: Customer | null,
    quote?: PrintableQuote,
    pack = false,
  ) {
    setPrintData({ customer, quote, pack });
    setTimeout(() => window.print(), 80);
  }
  const currentOpportunity = (id: string) =>
    ws.opportunities.find((o) => o.customer_id === id && opportunityOpen(o));
  const taskRow = (t: Task) => {
    const c = findCustomer(t.customer_id);
    return (
      <div className="task-row" key={t.id}>
        <button
          className="task-check"
          disabled={busy}
          aria-label={`Complete ${t.title}`}
          onClick={() =>
            run({ type: "complete_task", id: t.id }, "Task completed")
          }
        >
          <Check size={13} />
        </button>
        <button
          className="task-content"
          disabled={!c}
          onClick={() => c && openCustomer(c, t.opportunity_id ?? null)}
        >
          <strong>{t.title}</strong>
          <span>
            {c?.name ?? "Dealership task"} <i>·</i> {taskLabel(t)} <i>·</i>{" "}
            {ws.staff.find((m) => m.id === t.assigned_to)?.name ?? "Unassigned"}
          </span>
        </button>
        <span className={`task-date ${t.due_date < today ? "late" : ""}`}>
          {t.due_date < today
            ? "Overdue"
            : t.due_date === today
              ? "Today"
              : dateLabel(t.due_date)}
        </span>
      </div>
    );
  };
  const visitCard = (v: Workspace["visits"][number]) => {
    const c = findCustomer(v.customer_id);
    if (!c) return null;
    const { opportunity, choices, vehicleLabel } = showroomVisitContext(v, ws);
    const profileOpportunityId = opportunity?.id ?? v.opportunity_id ?? null;
    return (
      <article className={`visit-card visit-${visitStatus(v)}`} key={v.id}>
        <div className="visit-top">
          <Avatar name={c.name} />
          <div>
            <button
              className="name-button"
              onClick={() => openCustomer(c, profileOpportunityId)}
            >
              {c.name}
            </button>
            <span>{opportunity?.source || c.source}</span>
          </div>
          <Badge value={visitStatus(v)} />
        </div>
        <div className="visit-vehicle">
          <Car size={17} />
          {choices.length ? (
            <select
              aria-label={`Open an active opportunity for ${c.name}`}
              value=""
              onChange={(e) =>
                e.target.value && openCustomer(c, e.target.value)
              }
            >
              <option value="">
                Choose an active opportunity ({choices.length})
              </option>
              {choices.map((o) => (
                <option value={o.id} key={o.id}>
                  {o.title} · {o.vehicle_interest || "No vehicle selected"}
                </option>
              ))}
            </select>
          ) : (
            <span>{vehicleLabel}</span>
          )}
        </div>
        <div className="visit-times">
          <span>
            <Clock size={13} />
            Arrived {time(v.arrived_at)}
          </span>
          <span>
            {v.departed_at ? "Left " + time(v.departed_at) : "Still here"}
          </span>
        </div>
        <div className="visit-actions">
          <button
            className="btn small"
            onClick={() => openCustomer(c, profileOpportunityId)}
          >
            Open profile
            <ArrowUpRight size={13} />
          </button>
          {!v.departed_at && (
            <VisitCheckout ws={ws} visit={v} busy={busy} run={run} />
          )}
        </div>
      </article>
    );
  };
  return (
    <>
      <div className="app-shell">
        {mobileNav && (
          <button
            className="nav-scrim"
            aria-label="Close navigation"
            onClick={() => setMobileNav(false)}
          />
        )}
        <aside id="workspace-sidebar" ref={sidebar} inert={smallScreen && !mobileNav} className={`sidebar ${mobileNav ? "mobile-open" : ""}`}>
            {smallScreen && mobileNav && <button className="drawer-close" aria-label="Close menu" onClick={()=>setMobileNav(false)}><X size={19}/></button>}
          <div className="brand">
            <img src="/drive-max-logo.webp" alt="Drive Max Used Cars" />
            <span>DEALERSHIP WORKSPACE</span>
          </div>
          <div className="dealership-switch">
            <span className="dealer-icon">DM</span>
            <div>
              <strong>Drive Max</strong>
              <small>New Bern, North Carolina</small>
            </div>
            <ShieldCheck size={16} />
          </div>
          <nav aria-label="Main navigation" className="grouped-navigation">
            <button className={view==="Overview"?"nav-item active":"nav-item"} onClick={()=>navigate("Overview")}><LayoutDashboard size={18}/>Today</button>
            {navGroups.map(group=>{
              const items=group.items.filter(([name])=>canAccessView(ws.member.role,name));
              return items.length ? <NavigationGroup key={group.name} label={group.name} active={items.some(([name])=>name===view)}>
                {items.map(([name,Icon])=><button key={name} aria-current={view===name?"page":undefined} className={view===name?"nav-item active":"nav-item"} onClick={()=>navigate(name)}>
                  <Icon size={17}/><span>{name}</span>{name==="Showroom" && active.length>0 && <b>{active.length}</b>}{name==="Planner" && overdue.length>0 && <span className="nav-dot"/>}
                </button>)}
              </NavigationGroup> : null;
            })}
          </nav>
          <div className="sidebar-bottom">
            <div className="sidebar-note">
              <span className="pulse-dot" />
              <div>
                <strong>
                  {demo ? "Explore your next chapter" : "Your daily workspace"}
                </strong>
                <p>
                  {demo
                    ? "Try the workflow with sample customers."
                    : "Appointments, deals and follow-up."}
                </p>
              </div>
            </div>
            <button
              className={view === "Workspace" ? "nav-item active" : "nav-item"}
              onClick={() => navigate("Workspace")}
            >
              <Settings size={18} />
              Settings
            </button>
            <div className="sidebar-user">
              <Avatar name={ws.member.name} size="small" />
              <div>
                <strong>{ws.member.name}</strong>
                <small>{roleLabel(ws.member.role)}</small>
              </div>
              {demo ? (
                <a href="/login" aria-label="Sign in">
                  <LogOut size={17} />
                </a>
              ) : (
                <form action={signOut}>
                  <button aria-label="Sign out" type="submit">
                    <LogOut size={17} />
                  </button>
                </form>
              )}
            </div>
          </div>
        </aside>
        <div className="workspace">
          <header className="topbar">
            <button
              ref={menuButton} aria-expanded={mobileNav} aria-controls="workspace-sidebar"
              className="mobile-menu icon-btn"
              aria-label="Open navigation"
              onClick={() => setMobileNav(true)}
            >
              <Menu size={21} />
            </button>
            <div className="breadcrumb">
              Workspace
              <ChevronRight size={13} />
              <strong>{view === "Workspace" ? "Settings" : view === "Overview" ? "Today" : view}</strong>
            </div>
            <div className="topbar-actions">
              <WorkspaceSearch ws={ws} onSelect={openHit}/>
              <AttentionBell
                feed={bellFeed}
                error={alerts.error}
                busy={busy}
                onOpen={openAttention}
                onRefresh={alerts.reload}
              />
              <button
                className="icon-btn refresh-btn"
                aria-label="Refresh workspace"
                onClick={refresh}
                disabled={busy}
              >
                <RefreshCw size={17} />
              </button>
              <span className="top-avatar">
                <Avatar name={ws.member.name} size="small" />
              </span>
            </div>
          </header>
          {demo && (
            <div className="demo-banner">
              <span>
                <span className="demo-pill">DEMO</span>Sample customers. Changes
                reset when you refresh.
              </span>
              <a href="/login">
                Open your live workspace
                <ArrowRight size={13} />
              </a>
            </div>
          )}
          <main className="content">
            {error && (
              <div className="error-notice" role="alert">
                {error}
                <button onClick={() => setError("")} aria-label="Dismiss error">
                  <X size={15} />
                </button>
              </div>
            )}
            <div
              className={`page-heading ${view === "Overview" ? "overview-heading" : ""}`}
            >
              <div>
                <div className="eyebrow">
                  {view === "Overview"
                    ? new Date(today + "T12:00:00Z").toLocaleDateString(
                        "en-US",
                        { weekday: "long", month: "long", day: "numeric" },
                      )
                    : "DRIVE MAX CRM"}
                </div>
                <h1>
                  {view === "Overview"
                    ? "Today"
                    : view === "Workspace"
                      ? "Settings"
                      : view}
                </h1>
                <p>
                  {
                    {
                      Overview:
                        "Assigned work, customer replies and dealership deadlines.",
                      "Website activity":
                        "Vehicle interest, visitor journeys, and leads from your online showroom.",
                      "Customer gallery":
                        "Customer memories and dealership photos for your website.",
                      "Website chat":
                        "Website visitors, real conversations, and the next appointment.",
                      "Management reports":
                        "Saved dashboards, comparisons, and scheduled snapshots.",
                      Service:
                        "Repair orders, customer promises, and service history.",
                      "F&I Products":
                        "Service contracts, coverage records, and cancellations.",
                      "Sales reports":
                        "See where opportunities progress and where the process needs attention.",
                      Inventory:
                        "Your stock, your numbers, ready for the next conversation.",
                      Customers:
                        "Know the person. Remember the conversation. Find the next step.",
                      Showroom:
                        "Every visit counts. See who’s here and how their visit went.",
                      Planner:
                        "A thoughtful follow-up starts with a clear plan.",
                      Desking:
                        "Build the proposal. Keep the history. Move the deal forward.",
                      "Title Clerk":
                        "From sold deal to completed title. Every step, document and temporary tag.",
                      "Document Vault":
                        "Private paperwork, organized by customer and vehicle.",
                      Appraisals:
                        "Keep your trade conversations and working values together.",
                      "Trade-ins":
                        "Receive, prepare, and route every trade to retail or wholesale.",
                      "Money owed":
                        "Expected funds, recorded receipts, and every outstanding balance.",
                      Payments:
                        "Collect a card payment and print a customer receipt.",
                      Collections:
                        "Track your in-house accounts, collect payments, and review the portfolio.",
                      Accounting:
                        "Your inventory investment, deal profit, and team earnings.",
                      Conversations:
                        "One place for the conversation, from first hello to follow-up.",
                      Workspace: canManage(ws.member.role)
                        ? "Manage your account, team and dealership preferences."
                        : "Manage your account and communication preferences.",
                    }[view]
                  }
                </p>
              </div>
              <div className="ops-actions">
                {view === "Desking" &&
                  canDesk(ws.member.role) &&
                  !quickQuoteOpen && (
                    <button
                      className="btn primary"
                      onClick={() => {
                        setError("");
                        setQuickQuoteOpen(true);
                      }}
                    >
                      <Calculator size={17} />
                      Quick quote
                    </button>
                  )}
                {!quickQuoteOpen && (view==="Customers" || view==="Showroom" || (view==="Inventory" && canManage(ws.member.role))) && (
                    <button
                      className="btn primary"
                      onClick={() => {
                        if (view === "Inventory") {
                          setInventoryEdit(null);
                          setModal("inventory");
                        } else {
                          setEdit(null);
                          setModal("customer");
                        }
                      }}
                    >
                      <Plus size={17} />
                      {view === "Inventory" ? "Add vehicle" : "Add customer"}
                    </button>
                  )}
              </div>
            </div>
            {view === "Planner" && (
              <div className="task-scope">
                <span>
                  {canManage(ws.member.role)
                    ? "Team follow-up"
                    : "Your assigned follow-up"}
                </span>
                {canManage(ws.member.role) && (
                  <label>
                    Show tasks for
                    <select
                      aria-label="Task owner filter"
                      value={taskScope}
                      onChange={(e) => setTaskScope(e.target.value)}
                    >
                      <option value="all">Entire team</option>
                      <option value="unassigned">Unassigned</option>
                      {ws.staff.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                          {m.id === myStaffId(ws) ? " (me)" : ""}
                          {!m.active ? " (inactive)" : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            )}
            {view === "Management reports" && canManage(ws.member.role) && (
              <ManagementReports
                onScoreOpen={link=>{if("customer" in link) openCustomerId(link.customer,link.opportunity,link.tab); else navigate(link.view,link.id);}}
                ws={ws}
                run={run}
                busy={busy}
                demo={demo}
                onRefresh={refresh}
                onOpen={(row) => {
                  if (row.service_id) {
                    navigate("Service",row.service_id);
                  } else if (row.customer_id) {
                    const c = ws.customers.find(
                      (c) => c.id === row.customer_id,
                    );
                    if (c) openCustomer(c, row.opportunity_id ?? null);
                  } else if (row.inventory_id) {
                    const v = ws.inventory.find(
                      (v) => v.id === row.inventory_id,
                    );
                    if (v) {
                      navigate("Inventory",v.id);
                    }
                  }
                }}
              />
            )}
            {view === "Service" && canManage(ws.member.role) && (
              <ServiceWorkspace
                key={serviceId ?? "service"}
                ws={ws}
                run={run}
                busy={busy}
                initialOrderId={serviceId}
                onCustomer={(id, opp) => {
                  const c = ws.customers.find((c) => c.id === id);
                  if (c) openCustomer(c, opp ?? null);
                }}
              />
            )}
            {view === "F&I Products" && canDesk(ws.member.role) && (
              <ProtectionWorkspace ws={ws} run={run} busy={busy} demo={demo} />
            )}
            {view === "Sales reports" && canManage(ws.member.role) && (
              <SalesReports ws={ws} run={run} busy={busy} error={error} />
            )}
            {view === "Money owed" && canManage(ws.member.role) && (
              <MoneyOwed key={"money:"+routeVersion} initialOpportunityId={recordId}
                ws={ws}
                run={run}
                busy={busy}
                error={error}
                onOpen={openCustomer}
              />
            )}
            {view === "Inventory" && canManage(ws.member.role) && (
              <InventoryPreparation ws={ws} run={run} busy={busy} />
            )}
            {view === "Overview" && (
              <div className="overview-dashboard">
                <div className="stat-grid">
                  <Stat
                    title="In the showroom"
                    value={active.length}
                    sub={`${todayVisits.length} total visits today`}
                    icon={<DoorOpen />}
                    color="red"
                    onClick={() => openDrill("showroom")}
                  />
                  <Stat
                    title="Follow-ups due"
                    value={dueTasks.length}
                    sub={
                      overdue.length
                        ? `${overdue.length} need a little attention`
                        : "You’re up to date"
                    }
                    icon={<CalendarCheck />}
                    color="amber"
                    onClick={() => openDrill("tasks")}
                  />
                  <Stat
                    title="Active customers"
                    value={openCustomers.length}
                    sub="Open opportunities in your book"
                    icon={<Users />}
                    color="blue"
                    onClick={() => openDrill("customers")}
                  />
                  <Stat
                    title="Sold this month"
                    value={soldMonth.length}
                    sub="Relationships worth celebrating"
                    icon={<CheckCircle2 />}
                    color="green"
                    onClick={() => openDrill("sold")}
                  />
                </div>
                <WorkToday ws={ws} feed={alerts.feed} filter={todayFilter} scope={todayScope} onFilter={changeQueue}
                   busy={busy} onDismiss={changeQueueDismissal}
                   onCustomer={openCustomer} onAppointment={setAppointmentDialog} onTask={setAttentionTask} onAlert={openAttention} onRecord={navigate}
                   onReview={item=>{if(item.kind!=="task"&&item.kind!=="chat") void run({type:"review_attention",kind:item.kind,id:item.id},"Alert reviewed");}}/>
                {alerts.error && <p role="alert" className="form-error">{alerts.error} <button className="text-btn" onClick={alerts.reload}>Retry alerts</button></p>}
                {!!alerts.feed.websiteIntake?.pending && <p role="status">{alerts.feed.websiteIntake.pending} website inquiries waiting to import.</p>}
                {!!alerts.feed.websiteInventory?.pending && canManage(ws.member.role) && <button className="btn" onClick={()=>navigate("Inventory")}>{alerts.feed.websiteInventory.pending} listings waiting to sync</button>}
                {!!alerts.feed.emailQueue?.pending && <p role="status">{alerts.feed.emailQueue.pending} emails queued for delivery.</p>}
                <details className="today-extra"><summary>Appointments and buyer matches</summary>
                  <AppointmentOverview ws={ws} onSchedule={()=>setAppointmentDialog("new")} onOpen={setAppointmentDialog}/>
                  <BuyerMatches ws={ws} run={run} busy={busy} onCustomer={openCustomer}/>
                </details>
                {canManage(ws.member.role) && <details className="today-extra"><summary>Sales activity and conversion</summary><OverviewFunnel ws={ws} onCustomer={openCustomer}/></details>}
                <details className="today-extra"><summary>Recent customer activity</summary><div className="recent-list">
                  {ws.activities.length ? [...ws.activities].sort((a,b)=>b.created_at.localeCompare(a.created_at)).slice(0,4).map(a=>{
                    const c=findCustomer(a.customer_id); return c && <button className="drill-row" key={a.id} onClick={()=>openCustomer(c,a.opportunity_id)}><strong>{c.name}</strong><span>{a.kind} · {dateLabel(dayKey(a.created_at))}</span></button>;
                  }) : <p>No customer activity yet.</p>}
                </div></details>
                {["sold","customers","tasks","showroom"].includes(drill) && <Modal title={({sold:"Sold this month",customers:"Active customers",tasks:"Follow-ups due",showroom:"In the showroom"})[drill] ?? ""} onClose={()=>openDrill("")}>
                  <div className="today-drill">
                  {drill==="sold" && (soldMonth.length ? soldMonth.map(o=><button className="drill-row" key={o.id} onClick={()=>openCustomerId(o.customer_id,o.id,"Delivery")}><strong>{findCustomer(o.customer_id)?.name}</strong><span>{o.vehicle_interest || o.title} · {dateLabel(o.sold_on!)}</span></button>) : <p>No sales this month.</p>)}
                  {drill==="customers" && (openCustomers.length ? openCustomers.map(c=><button className="drill-row" key={c.id} onClick={()=>openCustomer(c)}><strong>{c.name}</strong><span>{c.phone || c.email}</span></button>) : <p>No active customers.</p>)}
                  {drill === "tasks" && (dueTasks.length ? dueTasks.map(task => {
                    const customer = findCustomer(task.customer_id);
                    return (
                      <button className="drill-row" key={task.id}
                        onClick={() => customer ? openCustomer(customer, task.opportunity_id) : setAttentionTask(task)}>
                        <strong>{task.title}</strong>
                        <span>{customer ? `${customer.name} · View profile` : "Team task"} · {dateLabel(task.due_date)}</span>
                      </button>
                    );
                  }) : <p>No follow-ups due.</p>)}
                  {drill==="showroom" && (active.length ? active.map(visitCard) : <p>No visitors checked in.</p>)}
                  </div></Modal>}
              </div>
            )}
            {view === "Customers" && (
              <CustomerSearch
                ws={ws}
                query=""
                initialStatus={stage}
                onOpen={openCustomer}
              />
            )}
            {view === "Accounting" && canManage(ws.member.role) && (
              <Accounting onRefresh={refresh} ws={ws} run={run} busy={busy} demo={demo} />
            )}
            {view === "Payments" && <Payments ws={ws} demo={demo} />}
            {view === "Collections" && canManage(ws.member.role) && <CollectionsWorkspace ws={ws} demo={demo} />}
            {view === "Trade-ins" && canManage(ws.member.role) && (
              <TradeIntake
                ws={ws}
                run={run}
                busy={busy}
                onCustomer={(id, opp) => {
                  const c = findCustomer(id);
                  if (c) openCustomer(c, opp);
                }}
              />
            )}
            {view === "Inventory" && (
              <InventoryView demo={demo} onSelectStock={id=>recordSelection("Inventory",id)} key={"stock:"+routeVersion} initialInventoryId={recordId} ws={ws} run={run} onOpenDeal={openCustomer}
                canEdit={canManage(ws.member.role)}
                showCosts={canDesk(ws.member.role)}
                inventory={ws.inventory}
                websiteInventory={ws.website_inventory}
                websiteConnected={alerts.feed.websiteInventory?.connected}
                onRefresh={refresh}
                busy={busy}
                onAdd={() => {
                  setInventoryEdit(null);
                  setModal("inventory");
                }}
                onEdit={(v) => {
                  setInventoryEdit(v);
                  setModal("inventory");
                }}
              />
            )}
            {view === "Showroom" && (
              <Showroom
                visits={ws.visits}
                card={visitCard}
                onFindCustomer={() => navigate("Customers")}
              />
            )}
            {view === "Planner" && (
              <>
                <div className="view-controls">
                  <div className="date-control">
                    <button
                      aria-label="Previous period"
                      onClick={() =>
                        setPlanDate(
                          planMode === "Month"
                            ? addMonths(planDate, -1)
                            : addDays(planDate, planMode === "Day" ? -1 : -7),
                        )
                      }
                    >
                      <ChevronLeft size={18} />
                    </button>
                    <input
                      aria-label="Planner date"
                      type="date"
                      value={planDate}
                      onChange={(e) =>
                        e.target.value && setPlanDate(e.target.value)
                      }
                    />
                    <button
                      aria-label="Next period"
                      onClick={() =>
                        setPlanDate(
                          planMode === "Month"
                            ? addMonths(planDate, 1)
                            : addDays(planDate, planMode === "Day" ? 1 : 7),
                        )
                      }
                    >
                      <ChevronRight size={18} />
                    </button>
                    <button onClick={() => setPlanDate(today)}>Today</button>
                  </div>
                  <div className="planner-actions">
                    <div className="segmented">
                      {(["Day", "Week", "Month"] as const).map((m) => (
                        <button
                          key={m}
                          className={planMode === m ? "chosen" : ""}
                          onClick={() => setPlanMode(m)}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                    <button className="btn" onClick={() => setModal("task")}>
                      <Plus size={15} />
                      Add task
                    </button>
                    <button
                      className="btn primary"
                      onClick={() => {
                        setError("");
                        setAppointmentDialog("new");
                      }}
                    >
                      <CalendarDays size={15} />
                      Schedule appointment
                    </button>
                  </div>
                </div>
                {overdue.length > 0 && (
                  <section className="panel overdue-panel">
                    <SectionTitle
                      title={`${overdue.length} overdue ${overdue.length === 1 ? "follow-up" : "follow-ups"}`}
                      subtitle="A small nudge can start the conversation again."
                    />
                    {overdue.map(taskRow)}
                  </section>
                )}
                <Planner
                  mode={planMode}
                  date={planDate}
                  today={today}
                  tasks={openTasks}
                  appointments={plannedAppointments}
                  ws={ws}
                  onAppointment={(a) => {
                    setError("");
                    setAppointmentDialog(a);
                  }}
                  taskRow={taskRow}
                  open={(t) => {
                    const c = findCustomer(t.customer_id);
                    if (c) openCustomer(c);
                  }}
                  onDay={(d) => {
                    setPlanDate(d);
                    setPlanMode("Day");
                  }}
                />
              </>
            )}
            {view === "Desking" &&
              canDesk(ws.member.role) &&
              quickQuoteOpen && (
                <QuickQuote
                  ws={ws}
                  demo={demo}
                  busy={busy}
                  error={error}
                  onClearError={() => {
                    setError("");
                    setPrintData(null);
                  }}
                  onClose={() => {
                    setQuickQuoteOpen(false);
                    setPrintData(null);
                    setError("");
                  }}
                  onPrint={(quote) => print(null, quote)}
                  onCreate={async (command) => {
                    const result = await run(
                      command,
                      "Customer created · quick quote saved",
                    );
                    return result;
                  }}
                  onComplete={(id, opportunityId) => {
                    setQuickQuoteOpen(false);
                    setPrintData(null);
                    openCustomerId(id, opportunityId ?? null, opportunityId ? "Desking" : "Activity");
                    setNote("");
                  }}
                />
              )}
            {view === "Desking" && canDesk(ws.member.role) && !quickQuoteOpen && !customer && (
              <WorkingDeskDrafts key={ws.org.id + "/" + ws.member.id} ws={ws} demo={demo} onResume={key => {
                if (key === "quick") {
                  setError("");
                  setQuickQuoteOpen(true);
                } else {
                  const deal = ws.opportunities.find(o => o.id === key && opportunityOpen(o));
                  if (deal) openCustomerId(deal.customer_id, deal.id, "Desking");
                }
              }}/>
            )}
            {view === "Desking" &&
              canDesk(ws.member.role) &&
              !quickQuoteOpen && (
                <section className="panel">
                  <SectionTitle
                    title="Saved proposals"
                    subtitle="Each saved quote keeps its own version of the numbers."
                  />
                  {ws.quotes.length ? (
                    <div className="table-scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>Customer / vehicle</th>
                            <th>Sale price</th>
                            <th>Estimated balance</th>
                            <th>Created</th>
                            <th />
                          </tr>
                        </thead>
                        <tbody>
                          {ws.quotes
                            .slice()
                            .sort((a, b) =>
                              b.created_at.localeCompare(a.created_at),
                            )
                            .map((q) => {
                              const c = findCustomer(q.customer_id);
                              return (
                                <tr key={q.id}>
                                  <td>
                                    <button
                                      className="name-button"
                                      onClick={() => {
                                        if (c) {
                                          openCustomer(
                                            c,
                                            q.opportunity_id ?? null, q.opportunity_id ? "Desking" : "Activity",
                                          );
                                        }
                                      }}
                                    >
                                      {c?.name}
                                    </button>
                                    <small className="subtext">
                                      {q.vehicle}
                                    </small>
                                  </td>
                                  <td>{money(q.values.price)}</td>
                                  <td>{money(quoteMath(q.values).balance)}</td>
                                  <td>{dateLabel(dayKey(q.created_at))}</td>
                                  <td>
                                    <button
                                      className="btn small"
                                      onClick={() => c && print(c, q)}
                                    >
                                      <Printer size={14} />
                                      Print quote
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <Empty
                      title="No saved proposals yet."
                      body="Use Quick quote for a temporary estimate, or open a customer profile to save a proposal."
                      action={
                        <button
                          className="btn"
                          onClick={() => navigate("Customers")}
                        >
                          Open customers
                        </button>
                      }
                    />
                  )}
                  <div className="panel-foot">
                    NC highway-use tax is calculated in Desking. Review the
                    selected payment option, taxes, and fees before delivery.
                  </div>
                </section>
              )}
            {view === "Title Clerk" && (
              <TitleClerk onSelectCase={id=>recordSelection("Title Clerk",id)} key={"titles:"+routeVersion} initialCaseId={recordId}
                ws={ws}
                demo={demo}
                run={run}
                busy={busy}
                onRefresh={refresh}
                onCustomer={openCustomer}
              />
            )}
            {view === "Document Vault" && (
              <DocumentVault
                ws={ws}
                demo={demo}
                onRefresh={refresh}
                onCustomer={openCustomer}
              />
            )}
            {view === "Appraisals" && canManage(ws.member.role) && (
              <Appraisals
                ws={ws}
                run={run}
                busy={busy}
                demo={demo}
                onCustomer={openCustomer}
              />
            )}
            {view === "Website activity" && canManage(ws.member.role) && (
              <WebsiteActivity
                ws={ws}
                demo={demo}
                onCustomer={async (id, opportunityId) => {
                  try {
                    const current = demo
                      ? ws
                      : await (
                          await fetch("/api/workspace", { cache: "no-store" })
                        ).json();
                    const customer = current.customers?.find(
                      (c: Customer) => c.id === id,
                    );
                    if (!customer) throw Error();
                    setWs(current);
                    openCustomer(customer, opportunityId);
                  } catch {
                    setError(
                      "Could not open the customer. Please refresh and try again.",
                    );
                  }
                }}
              />
            )}
            {view === "Customer gallery" && canManage(ws.member.role) && <CustomerGallery demo={demo} />}
            {view === "Website chat" && (
              <WebsiteChatInbox
                ws={ws}
                demo={demo}
                initialId={chatId}
                onCustomer={async (id, opportunityId) => {
                  try {
                    const current = demo
                      ? ws
                      : await (
                          await fetch("/api/workspace", { cache: "no-store" })
                        ).json();
                    const customer = current.customers?.find(
                      (c: Customer) => c.id === id,
                    );
                    if (!customer)
                      throw Error(
                        "Refresh the workspace to open this customer.",
                      );
                    setWs(current);
                    openCustomer(customer, opportunityId);
                  } catch {
                    setError(
                      "Could not open the customer. Please refresh and try again.",
                    );
                  }
                }}
              />
            )}
            {view === "Conversations" && (
              <ConversationsInbox onChat={id=>navigate("Website chat",id)}
                ws={ws}
                query=""
                onOpen={(c, channel, opportunityId) => {
                  openCustomer(c,opportunityId??null,
                    channel === "facebook"
                      ? "Facebook"
                      : channel === "sms"
                        ? "Texts"
                        : "Emails",
                  );
                }}
              />
            )}
            {view === "Workspace" && (
              <WorkspaceSettings ws={ws} demo={demo} run={run} busy={busy} error={error} section={recordId}
                onExport={exportData} onRefresh={refresh} onSection={changeSettings} guard={settingsGuard}
                onHoursSaved={(hours, revision) => setWs(previous => ({
                  ...previous, org: {...previous.org, staffed_hours: hours, staffed_hours_revision: revision},
                }))}
              />
            )}
            <footer className="workspace-footer">
              <span>
                DRIVE MAX CRM <i>·</i> Built around relationships.
              </span>
              <span>
                {demo ? "Interactive demo" : "Staff workspace"}{" "}
                <span className="dot green" />
              </span>
            </footer>
          </main>
        </div>
      </div>
      {toast && (
        <div className="toast" role="status">
          <CheckCircle2 size={18} />
          {toast}
        </div>
      )}
      {customer && (
        <CustomerProfile
          pencilFocus={deskPencilFocus}
          key={customer.id + ":" + profileNewOpportunity + ":" + profileVersion}
          initialNewOpportunity={profileNewOpportunity}
          ws={ws}
          customer={customer}
          demo={demo}
          busy={busy}
          error={error}
          run={run}
          onClose={closeCustomer}
          onNavigate={(tab, id, deskMenu) => profileRoute(customer.id, id, readProfileTab(tab, ws.member.role), true, deskMenu)}
          onBackToCustomer={id => backToCustomer(customer.id, id)}
          onRefresh={refresh}
          onOpenCustomer={openCustomer}
          onPrintQuote={(c, q) => print(c, q)}
          initialTab={profileTab}
          initialOpportunityId={selectedOpp}
        />
      )}
      {modal === "customer" && (
        <Modal
          title={edit ? "Edit customer" : "Start a new relationship"}
          subtitle="Customer identification, contact information, and co-buyer."
          onClose={() => {
            setModal(null);
            setEdit(null);
          }}
          wide
        >
          <CustomerForm
            ws={ws}
            demo={demo}
            existing={edit}
            onOpenMatch={(id, newOpportunity) => {
              setModal(null);
              setEdit(null);
              openCustomerId(id);
              setProfileNewOpportunity(newOpportunity);
              setError("");
            }}
            busy={busy}
            error={error}
            submit={async (data, appointment) => {
              const result = await run(
                edit
                  ? { type: "update_customer", id: edit.id, customer: data }
                  : { type: "create_customer", customer: data, appointment },
                edit
                  ? "Profile updated"
                  : appointment
                    ? "Customer added and appointment scheduled"
                    : "Customer added",
              );
              return result;
            }}
            onComplete={(id) => {
              setModal(null);
              setEdit(null);
              if (!edit) {
                openCustomerId(id);
                setNote("");
              }
            }}
          />
        </Modal>
      )}
      {attentionTask &&
        (attentionCustomer ? (
          <TaskAction
            task={attentionTask}
            customer={attentionCustomer}
            ws={ws}
            run={run}
            busy={busy}
            onOpenCustomer={() => {
              setAttentionTask(null);
              openCustomer(attentionCustomer, attentionTask.opportunity_id);
            }}
            onCompose={(compose) => {
              setAttentionCompose({
                customer: attentionCustomer,
                compose,
              });
              setAttentionTask(null);
            }}
            onClose={() => setAttentionTask(null)}
          />
        ) : (
          <Modal
            title={attentionTask.title}
            onClose={() => setAttentionTask(null)}
          >
            <div className="modal-form">
              <p>Due {attentionTask.due_date}</p>
              <button
                className="btn primary"
                disabled={busy}
                onClick={async () => {
                  if (
                    (
                      await run(
                        { type: "complete_task", id: attentionTask.id },
                        "Task completed",
                      )
                    ).ok
                  )
                    setAttentionTask(null);
                }}
              >
                Mark task complete
              </button>
              {error && (
                <p role="alert" className="form-error">
                  {error}
                </p>
              )}
            </div>
          </Modal>
        ))}
      {attentionCompose && (
        <MessageComposer
          onRefresh={refresh}
          ws={ws}
          customer={attentionCompose.customer}
          compose={attentionCompose.compose}
          run={run}
          busy={busy}
          onClose={() => setAttentionCompose(null)}
        />
      )}
      {appointmentDialog && (
        <AppointmentDialog
          key={appointmentDialog === "new" ? "new" : appointmentDialog.id}
          ws={ws}
          existing={appointmentDialog === "new" ? undefined : appointmentDialog}
          initialDate={
            appointmentDialog === "new" && view === "Planner"
              ? planDate
              : undefined
          }
          busy={busy}
          error={error}
          run={run}
          onClose={() => setAppointmentDialog(null)}
          onCustomer={(c, oid) => {
            setAppointmentDialog(null);
            openCustomer(c, oid);
          }}
        />
      )}
      {modal === "inventory" && canManage(ws.member.role) && (
        <Modal
          title={
            inventoryEdit
              ? "Edit inventory vehicle"
              : "Add an inventory vehicle"
          }
          subtitle="Enter it once. Bring it into any customer’s deal."
          onClose={() => {
            setModal(null);
            setInventoryEdit(null);
          }}
          wide
        >
          <InventoryForm
            sales={ws.sales}
            websiteConnected={alerts.feed.websiteInventory?.connected}
            onDelete={
              inventoryEdit && canManage(ws.member.role)
                ? async (reason) => {
                    const result = await run(
                      {
                        type: "delete_inventory",
                        id: inventoryEdit.id,
                        updated_at: inventoryEdit.updated_at,
                        reason,
                      },
                      "Inventory vehicle deleted",
                    );
                    if (result.ok) {
                      setModal(null);
                      setInventoryEdit(null);
                    }
                    return result.ok;
                  }
                : undefined
            }
            existing={inventoryEdit}
            busy={busy}
            error={error}
            demo={demo}
            submit={async (command) => {
              if (
                (
                  await run(
                    command,
                    inventoryEdit
                      ? "Inventory updated"
                      : "Vehicle added to inventory",
                  )
                ).ok
              ) {
                setModal(null);
                setInventoryEdit(null);
              }
            }}
          />
        </Modal>
      )}
      {modal === "task" && (
        <Modal
          title="Plan the next step"
          subtitle="Put a little intention into the next conversation."
          onClose={() => setModal(null)}
        >
          <form
            className="modal-form"
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const result = await run(
                {
                  type: "create_task",
                  ...(canManage(ws.member.role) &&
                  f.get("assigned_to") !== "auto"
                    ? { assigned_to: String(f.get("assigned_to")) || null }
                    : {}),
                  customer_id: String(f.get("customer")) || null,
                  title: String(f.get("title")),
                  due_date: String(f.get("date")),
                  kind: String(f.get("kind")) as "task",
                  channel: String(f.get("channel") || "call") as "call",
                },
                "Task added",
              );
              if (result.ok) setModal(null);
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
            {canManage(ws.member.role) && (
              <label>
                Assigned to
                <select name="assigned_to" defaultValue="auto">
                  <option value="auto">
                    Use customer’s assigned salesperson
                  </option>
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
            <label>
              Task title
              <input
                name="title"
                placeholder="What’s the next step?"
                required
                minLength={2}
                maxLength={250}
              />
            </label>
            <label>
              Customer
              <select name="customer" defaultValue={customer?.id ?? ""}>
                <option value="">Dealership task</option>
                {ws.customers
                  .filter(
                    (c) =>
                      canManage(ws.member.role) ||
                      c.assigned_to === myStaffId(ws),
                  )
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </label>
            <div className="form-grid">
              <label>
                Due date
                <input
                  name="date"
                  type="date"
                  defaultValue={planDate}
                  required
                />
              </label>
              <label>
                Type
                <select name="kind">
                  <option value="task">Task</option>
                  <option value="unsold_followup">Unsold follow-up</option>
                  <option value="sold_followup">Sold follow-up</option>
                </select>
              </label>
            </div>
            {error && <p className="form-error">{error}</p>}
            <button className="btn primary" disabled={busy}>
              Save task
            </button>
          </form>
        </Modal>
      )}
      {modal === "call" && customer && (
        <Modal
          title="Log a phone call"
          subtitle={customer.name}
          onClose={() => setModal(null)}
        >
          <form
            className="modal-form"
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              if (
                (
                  await run(
                    {
                      type: "add_activity",
                      customer_id: customer.id,
                      kind: "call",
                      body: `${f.get("direction")} · ${f.get("outcome")}\n${f.get("body")}`,
                    },
                    "Call logged",
                  )
                ).ok
              )
                setModal(null);
            }}
          >
            <div className="form-grid">
              <label>
                Direction
                <select name="direction">
                  <option>Outbound call</option>
                  <option>Inbound call</option>
                </select>
              </label>
              <label>
                Outcome
                <select name="outcome">
                  <option>Connected</option>
                  <option>Left voicemail</option>
                  <option>No answer</option>
                  <option>Wrong number</option>
                </select>
              </label>
            </div>
            <label>
              Call notes
              <textarea
                name="body"
                placeholder="What did you discuss? What happens next?"
                maxLength={7500}
              />
            </label>
            <p className="fine-print">
              This saves a call history entry. It does not place or record a
              call.
            </p>
            {error && <p className="form-error">{error}</p>}
            <button className="btn primary" disabled={busy}>
              Save call log
            </button>
          </form>
        </Modal>
      )}
      {printData && <PrintSheet data={printData} dealership={ws.org.name} />}
    </>
  );
}
function NavigationGroup({label,active,children}:{label:string;active:boolean;children:React.ReactNode}) {
  const [open,setOpen]=useState(active);
  useEffect(()=>{if(active)setOpen(true);},[active]);
  return <section className="navigation-group"><button className="group-toggle" aria-expanded={open} onClick={()=>setOpen(!open)}>{label}<ChevronRight size={15}/></button>{open && <div>{children}</div>}</section>;
}
function Stat({
  title,
  value,
  sub,
  icon,
  color,
  onClick,
}: {
  title: string;
  value: number;
  sub: string;
  icon: React.ReactNode;
  color: string;
  onClick: () => void;
}) {
  return (
    <button className={`stat-card stat-${color}`} onClick={onClick}>
      <div>
        <span>{title}</span>
        <span className={`stat-icon ${color}`}>{icon}</span>
      </div>
      <strong>{value.toString().padStart(2, "0")}</strong>
      <p>
        {sub}
        <ArrowUpRight size={14} />
      </p>
    </button>
  );
}
function Planner({
  mode,
  date,
  today,
  tasks,
  appointments,
  ws,
  onAppointment,
  taskRow,
  open,
  onDay,
}: {
  mode: "Day" | "Week" | "Month";
  date: string;
  today: string;
  tasks: Task[];
  appointments: Appointment[];
  ws: Workspace;
  onAppointment: (a: Appointment) => void;
  taskRow: (t: Task) => React.ReactNode;
  open: (t: Task) => void;
  onDay: (d: string) => void;
}) {
  const wd = new Date(date + "T12:00:00Z").getUTCDay(),
    start =
      mode === "Month"
        ? addDays(
            date.slice(0, 8) + "01",
            -new Date(date.slice(0, 8) + "01T12:00:00Z").getUTCDay(),
          )
        : addDays(date, -wd),
    days = Array.from({ length: mode === "Month" ? 42 : 7 }, (_, i) =>
      addDays(start, i),
    );
  if (mode === "Day")
    return (
      <section className="panel">
        <SectionTitle
          title={new Date(date + "T12:00:00Z").toLocaleDateString("en-US", {
            weekday: "long",
            month: "long",
            day: "numeric",
          })}
        />
        {appointments
          .filter((a) => appointmentLocalParts(a.starts_at).date === date)
          .map((a) => (
            <AppointmentRow
              key={a.id}
              appointment={a}
              ws={ws}
              onClick={onAppointment}
            />
          ))}
        {tasks.filter((t) => t.due_date === date).map(taskRow)}
        {!tasks.some((t) => t.due_date === date) &&
          !appointments.some(
            (a) => appointmentLocalParts(a.starts_at).date === date,
          ) && (
            <Empty
              title="A little breathing room."
              body="No open tasks or appointments on this day. Plan the next conversation or visit."
            />
          )}
      </section>
    );
  return (
    <section className={`panel calendar ${mode.toLowerCase()}`}>
      <div className="calendar-heading">
        <h2>
          {new Date(date + "T12:00:00Z").toLocaleDateString("en-US", {
            month: "long",
            year: "numeric",
          })}
        </h2>
        <span>
          {
            appointments.filter((a) =>
              days.includes(appointmentLocalParts(a.starts_at).date),
            ).length
          }{" "}
          appointments · {tasks.filter((t) => days.includes(t.due_date)).length}{" "}
          tasks · Eastern Time
        </span>
      </div>
      <div className="calendar-grid">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
          <div className="weekday" key={d}>
            {d}
          </div>
        ))}
        {days.map((d) => (
          <div
            className={`calendar-cell ${d === today ? "is-today" : ""} ${d.slice(0, 7) !== date.slice(0, 7) ? "outside" : ""}`}
            key={d}
          >
            <button className="calendar-day" onClick={() => onDay(d)}>
              {Number(d.slice(8))}
            </button>
            {appointments
              .filter((a) => appointmentLocalParts(a.starts_at).date === d)
              .map((a) => (
                <button
                  className="calendar-task appointment timed-appointment"
                  key={a.id}
                  onClick={() => onAppointment(a)}
                  title={`${appointmentKinds[a.kind]} · ${ws.staff.find((s) => s.id === a.assigned_to)?.name ?? ""} · ${a.description}`}
                >
                  <strong>{appointmentTime(a.starts_at)}</strong>
                  <span>
                    {ws.customers.find((c) => c.id === a.customer_id)?.name}
                  </span>
                  <small>{appointmentKinds[a.kind]}</small>
                </button>
              ))}
            {tasks
              .filter((t) => t.due_date === d)
              .map((t) => (
                <button
                  className={`calendar-task ${t.kind}`}
                  key={t.id}
                  onClick={() => (t.customer_id ? open(t) : onDay(d))}
                >
                  <span className="dot" />
                  {t.title}
                </button>
              ))}
          </div>
        ))}
      </div>
    </section>
  );
}
function PrintSheet({
  data,
  dealership,
}: {
  data: { customer: Customer | null; quote?: PrintableQuote; pack?: boolean };
  dealership: string;
}) {
  const { customer: c, quote: q, pack } = data;
  if (q && !pack)
    return <PriceQuotePrint customer={c} quote={q} dealership={dealership} />;
  if (!c) return null;
  return (
    <section className="print-sheet">
      <header>
        <img src="/drive-max-logo.webp" alt="Drive Max" />
        <div>
          <h1>{pack ? "Preliminary deal summary" : "Vehicle price quote"}</h1>
          <p>
            {dealership} · {dateLabel(dayKey())}
          </p>
        </div>
      </header>
      <h2>{c.name}</h2>
      <p>
        {c.phone} · {c.email}
      </p>
      <dl>
        <dt>Vehicle</dt>
        <dd>{q?.vehicle || c.vehicle_interest || "To be selected"}</dd>
        {q?.vehicle_details?.vin && (
          <>
            <dt>Vehicle VIN</dt>
            <dd>{q.vehicle_details.vin}</dd>
          </>
        )}
        <dt>Trade-in</dt>
        <dd>
          {q?.snapshot_version === 1
            ? q.trade_snapshot?.description ||
              (q.trade_snapshot
                ? vehicleName(q.trade_snapshot)
                : "None recorded")
            : c.trade_vehicle || "None recorded"}
        </dd>
        {q?.trade_snapshot && (
          <>
            <dt>Trade VIN</dt>
            <dd>
              {q.trade_snapshot.vin} ·{" "}
              {q.trade_snapshot.mileage.toLocaleString()} miles
            </dd>
          </>
        )}
      </dl>
      {q && (
        <>
          <table>
            <tbody>
              {(
                [
                  ["price", "Selling price"],
                  ["docFee", "Document fee"],
                  ["addOns", "Taxable add-ons"],
                  ["serviceContract", "Service contract"],
                  ["otherTaxes", "Other taxes"],
                  ["tax", "Estimated tax"],
                  ["titleFee", "Title / registration"],
                  ["tradeAllowance", "Less trade allowance"],
                  ["payoff", "Trade payoff"],
                  ["downPayment", "Cash down"],
                ] as [keyof QuoteValues, string][]
              )
                .filter(
                  ([k]) =>
                    k !== "serviceContract" ||
                    q.values.showProtectionProducts !== false,
                )
                .map(([k, label]) => (
                  <tr key={k}>
                    <td>{label}</td>
                    <td>{fullMoney(Number(q.values[k] ?? 0))}</td>
                  </tr>
                ))}
              <tr>
                <th>Estimated balance</th>
                <th>{fullMoney(quoteMath(q.values).balance)}</th>
              </tr>
            </tbody>
          </table>
          <p>
            {q.values.mode === "cash"
              ? "Cash transaction. Financing example only:"
              : "Illustrative payment:"}{" "}
            {fullMoney(quoteMath(q.values).payment)} / month · {q.values.months}{" "}
            months · {q.values.showAPR !== false && <>{quoteMath(q.values).disclosedApr}% APR · </>}
            {q.values.daysToFirstPayment ?? 30} days to first payment. Subject
            to lender terms.
          </p>
        </>
      )}
      {pack && (
        <>
          <h3>Deal folder checklist</h3>
          {[
            "Customer contact information verified",
            "Vehicle and VIN verified",
            "Trade title / payoff verified",
            "Insurance verified",
            "Buyer’s order reviewed",
            "Required disclosures reviewed",
            "Final contract and title documents completed",
            "Delivery and follow-up scheduled",
          ].map((t) => (
            <p className="print-check" key={t}>
              <span /> {t}
            </p>
          ))}
          <h3>Delivery notes</h3>
          <div className="writing-lines" />
        </>
      )}
      <footer>
        Preliminary worksheet only. Verify vehicle details, taxes, registration,
        payoff, and all figures. Financing is subject to lender approval. This
        document does not replace required contracts, disclosures, or title
        paperwork.
      </footer>
    </section>
  );
}
