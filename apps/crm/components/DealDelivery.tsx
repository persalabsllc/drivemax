"use client";
import { useState } from "react";
import {
  CheckCircle2,
  AlertCircle,
  Download,
  Save,
  ExternalLink,
} from "lucide-react";
import {
  canManage,
  type Workspace,
  type Opportunity,
  type Command,
} from "../lib/model";
import {
  emptyProgress,
  progressSchema,
  salesStages,
  fundingStages,
  deliveryChecks,
} from "../lib/sales-work";
import { DealDeposits } from "./DealDeposits";
import { DocumentUpload } from "./DocumentUpload";
import { SectionTitle } from "./ui";
export function DealDelivery({
  ws,
  opportunity: o,
  run,
  busy,
  demo,
  onRefresh,
}: {
  ws: Workspace;
  opportunity: Opportunity;
  run: (p: Command, message?: string) => Promise<{ ok: boolean }>;
  busy: boolean;
  demo: boolean;
  onRefresh?: () => Promise<void>;
}) {
  const saved = ws.deal_progress?.find((p) => p.id === o.id);
  const [draft, setDraft] = useState<typeof emptyProgress>(
    () =>
      saved ?? {
        ...emptyProgress,
        stage:
          o.status === "new"
            ? ("new" as const)
            : o.status === "appointment"
              ? ("appointment" as const)
              : ("contacted" as const),
      },
  );
  const [error, setError] = useState("");
  const patch = (values: Partial<typeof draft>) =>
    setDraft({ ...draft, ...values });
  const checks = deliveryChecks(ws, o);
  const manager = canManage(ws.member.role);
  const fundingOwner =
    manager ||
    (ws.member.role === "finance" &&
      saved?.funding_owner_id === ws.member.staff_id);
  const items = draft.funding_items ?? [];
  const fundingFiles = (ws.deal_files ?? []).filter(
    (f) => f.opportunity_id === o.id,
  );
  const changeItem = (id: string, patchItem: Partial<(typeof items)[number]>) =>
    patch({
      funding_items: items.map((item) =>
        item.id === id ? { ...item, ...patchItem } : item,
      ),
    });
  return (
    <section className="profile-work-section">
      <SectionTitle
        title="Deal progress & delivery"
        subtitle="Keep the next step, funding requirements, and delivery documents together."
      />
      <div className="form-grid">
        <label>
          Sales stage
          <select
            value={draft.stage}
            onChange={(e) =>
              patch({ stage: e.target.value as typeof draft.stage })
            }
          >
            {Object.entries(salesStages).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          Funding owner
          <select
            disabled={!manager}
            value={draft.funding_owner_id ?? ""}
            onChange={(e) =>
              patch({ funding_owner_id: e.target.value || null })
            }
          >
            <option value="">Unassigned</option>
            {ws.staff
              .filter(
                (s) =>
                  s.active && ["owner", "manager", "finance"].includes(s.role),
              )
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Funding status
          <select
            disabled={!fundingOwner}
            value={draft.funding}
            onChange={(e) =>
              patch({ funding: e.target.value as typeof draft.funding })
            }
          >
            {Object.entries(fundingStages).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          Lender
          <input
            disabled={!fundingOwner}
            value={draft.lender}
            onChange={(e) => patch({ lender: e.target.value })}
          />
        </label>
        <label>
          Funded on
          <input
            type="date"
            disabled={!fundingOwner}
            value={draft.funded_on}
            onChange={(e) => patch({ funded_on: e.target.value })}
          />
        </label>
      </div>
      <label>
        Lender instructions / existing stipulations
        <textarea
          disabled={!fundingOwner}
          value={draft.stipulations}
          onChange={(e) => patch({ stipulations: e.target.value })}
          placeholder="Proof of income, proof of residence, insurance binder…"
        />
      </label>
      <h3>Funding stipulations</h3>
      {items.map((item) => (
        <fieldset key={item.id} className="form-grid" disabled={!fundingOwner}>
          <label>
            Requirement
            <input
              maxLength={180}
              value={item.name}
              onChange={(e) => changeItem(item.id, { name: e.target.value })}
            />
          </label>
          <label>
            Item owner
            <select
              value={item.owner_id ?? ""}
              onChange={(e) =>
                changeItem(item.id, { owner_id: e.target.value || null })
              }
            >
              <option value="">Funding owner</option>
              {ws.staff
                .filter((s) => s.active)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Due on
            <input
              type="date"
              value={item.due}
              onChange={(e) => changeItem(item.id, { due: e.target.value })}
            />
          </label>
          <label>
            Supporting document
            <select
              value={item.document_id ?? ""}
              onChange={(e) =>
                changeItem(item.id, { document_id: e.target.value || null })
              }
            >
              <option value="">Choose from deal file</option>
              {fundingFiles.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <label className="check-line">
            <input
              type="checkbox"
              checked={item.done}
              onChange={(e) => changeItem(item.id, { done: e.target.checked })}
            />
            Cleared by lender
          </label>
          <button
            className="btn small"
            type="button"
            onClick={() =>
              patch({ funding_items: items.filter((i) => i.id !== item.id) })
            }
          >
            Remove item
          </button>
        </fieldset>
      ))}
      {fundingOwner && items.length < 30 && (
        <button
          className="btn small"
          type="button"
          onClick={() =>
            patch({
              funding_items: [
                ...items,
                {
                  id: crypto.randomUUID(),
                  name: "",
                  due: "",
                  done: false,
                  document_id: null,
                },
              ],
            })
          }
        >
          Add stipulation
        </button>
      )}
      {o.status === "sold" && manager && (
        <a className="btn small" href={"?view=money-owed&opportunity=" + o.id}>
          Review funding and receipts
        </a>
      )}
      <label>
        Secure credit application link
        <input
          type="url"
          placeholder="https://…"
          value={draft.credit_url}
          onChange={(e) => patch({ credit_url: e.target.value })}
        />
      </label>
      {draft.credit_url.startsWith("https://") && (
        <a
          className="btn small"
          href={draft.credit_url}
          target="_blank"
          rel="noopener noreferrer"
        >
          <ExternalLink size={14} />
          Open application provider
        </a>
      )}
      <p className="work-note">
        Application submissions and lender decisions are recorded here by staff.
        This does not submit an application to a lender.
      </p>
      <h3>Before you print</h3>
      <div className="delivery-checks">
        {checks.map((c) => (
          <div key={c.key} className={c.ready ? "ready" : "missing"}>
            {c.ready ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
            <span>{c.label}</span>
            <strong>{c.ready ? "Present" : "Needs review"}</strong>
          </div>
        ))}
      </div>
      <h3>Delivery checklist</h3>
      {[
        ["identity", "Buyer / co-buyer identification reviewed"],
        ["insurance", "Insurance verified"],
        ["trade", "Trade title, lienholder and payoff verified"],
        ["products", "Products and terms accepted or declined"],
        ["funds", "Funds / lender requirements cleared"],
        ["odometer", "Odometer and disclosures reviewed"],
        ["signatures", "Required signatures and copies complete"],
        ["keys", "Keys, vehicle condition and delivery reviewed"],
      ].map(([k, label]) => (
        <label className="check-line" key={k}>
          <input
            type="checkbox"
            checked={draft.delivery[k] ?? false}
            onChange={(e) =>
              patch({ delivery: { ...draft.delivery, [k]: e.target.checked } })
            }
          />
          {label}
        </label>
      ))}
      <label>
        Delivery notes
        <textarea
          value={draft.notes}
          onChange={(e) => patch({ notes: e.target.value })}
        />
      </label>
      <button
        className="btn primary"
        disabled={busy}
        onClick={async () => {
          const p = progressSchema.safeParse(draft);
          if (!p.success) {
            setError(p.error.issues[0].message);
            return;
          }
          const result = await run(
            {
              type: "save_deal_progress",
              id: o.id,
              revision: saved?.revision ?? 0,
              progress: p.data,
            },
            "Deal progress saved",
          );
          if (result.ok) setError("");
        }}
      >
        <Save size={15} />
        Save deal progress
      </button>
      <DealDeposits ws={ws} opportunityId={o.id} demo={demo} />
      <div className="deal-files">
        <SectionTitle
          title="Deal file"
          subtitle="Signed paperwork, insurance, and finalized packets. Also searchable in Document Vault."
        />
        <DocumentUpload
          role={ws.member.role}
          metadata={{
            customer_id: o.customer_id,
            opportunity_id: o.id,
            inventory_id: null,
          }}
          demo={demo}
          disabled={busy}
          onRefresh={onRefresh}
        />
        {(ws.deal_files ?? [])
          .filter((f) => f.opportunity_id === o.id)
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .map((f) => (
            <div className="deal-file" key={f.id}>
              <span>
                <strong>{f.name}</strong>
                <small>
                  {f.kind} · {Math.ceil(f.size / 1024)} KB ·{" "}
                  {new Date(f.created_at).toLocaleDateString()}
                </small>
              </span>
              <a
                className="btn small"
                href={`/api/deal-files/${f.id}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Download size={14} />
                Download
              </a>
            </div>
          ))}
      </div>
      {error && (
        <p className="error-notice" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
