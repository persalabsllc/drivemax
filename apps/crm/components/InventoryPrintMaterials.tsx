"use client";

import { useEffect, useRef, useState } from "react";
import { Download, FileText, Printer, ShieldCheck } from "lucide-react";
import { Modal } from "./ui";
import { vehicleName, type InventoryVehicle } from "../lib/vehicles";
import {
  defaultPrintMaterials,
  printMaterialsFilename,
  printMaterialsInstructions,
  printMaterialsSchema,
  printVehicleSchema,
  stickerTotal,
  type PrintMaterialsDraft,
} from "../lib/inventory-print";
import { uploadDocument } from "../lib/document-upload";
import {
  getGuide,
  saveGuide,
  guideTermsSchema,
  guideDraftFromTerms,
  type GuideRequest,
  type GuideTerms,
} from "../lib/buyers-guide";
import { dayKey, money } from "../lib/model";
import StickerSpecifications from "./StickerSpecifications";
import { emptyStickerSpecs } from "../lib/vehicle-specifications";
import InventoryTitleApplication from "./InventoryTitleApplication";
import { defaultInventoryTitle } from "../lib/inventory-title";

export default function InventoryPrintMaterials({
  vehicle,
  onClose,
  demo = false,
  dealId,
  onSaved,
  onHistoricalReview,
}: {
  demo?: boolean;
  dealId?: string;
  onSaved?: () => void;
  onHistoricalReview?: (terms: GuideTerms, reason: string) => void;
  vehicle: Pick<
    InventoryVehicle,
    | "id"
    | "price"
    | "vin"
    | "year"
    | "make"
    | "model"
    | "trim"
    | "stock_number"
    | "mileage"
    | "color"
  >;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(() => ({
    ...defaultPrintMaterials(vehicle),
    sticker: !dealId,
  }));
  const savedGuide = useRef<string | null>(null);
  const [guideLoading, setGuideLoading] = useState(true),
    [revision, setRevision] = useState(0),
    [reason, setReason] = useState(""),
    [guideError, setGuideError] = useState(""),
    [guideBusy, setGuideBusy] = useState(false),
    [loadKey, reload] = useState(0);
  const scope: GuideRequest["scope"] = dealId ? "deal" : "stock",
    target = dealId ?? vehicle.id;
  useEffect(() => {
    let active = true;
    setGuideLoading(true);
    setGuideError("");
    getGuide(scope, target, demo)
      .then((record) => {
        if (active) {
          setRevision(record.revision);
          savedGuide.current = record.terms
            ? JSON.stringify(guideTermsSchema.parse(record.terms))
            : null;
          if (record.terms) setDraft((d) => ({ ...d, ...record.terms! }));
        }
      })
      .catch((e) => {
        if (active) setGuideError(e.message);
      })
      .finally(() => {
        if (active) setGuideLoading(false);
      });
    return () => {
      active = false;
    };
  }, [scope, target, demo, loadKey]);
  async function persistGuide() {
    setGuideBusy(true);
    setError("");
    setNotice("");
    try {
      const terms = guideTermsSchema.parse(draft);
      if (reason.trim().length < 3)
        throw Error("Enter the reason for establishing or changing the Guide.");
      if (onHistoricalReview) {
        onHistoricalReview(terms, reason.trim());
        onClose();
        return;
      }
      await saveGuide({ scope, id: target, revision, terms, reason }, demo);
      setRevision(revision + 1);
      savedGuide.current = JSON.stringify(terms);
      setReason("");
      setNotice("Buyers Guide terms saved.");
      onSaved?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save Guide.");
    } finally {
      setGuideBusy(false);
    }
  }
  const [working, setWorking] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const generating = useRef(false);
  const change = <K extends keyof PrintMaterialsDraft>(
    key: K,
    value: PrintMaterialsDraft[K],
  ) => {
    setDraft((previous) => ({ ...previous, [key]: value }));
    setError("");
    setNotice("");
  };
  const anySelected =
    draft.sticker || draft.buyersGuide || draft.titleApplication;
  const total = stickerTotal(
    Number(draft.price),
    Number(draft.administrationFee),
  );

  async function output(print: boolean) {
    if (generating.current) return;
    if (draft.buyersGuide && (guideLoading || guideError)) {
      setError("Load the saved Buyers Guide before printing.");
      return;
    }
    setError("");
    setNotice("");
    const parsed = printMaterialsSchema.safeParse(draft);
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    const publicVehicle = printVehicleSchema.safeParse(vehicle);
    if (!publicVehicle.success) {
      setError("Save valid vehicle details in inventory before printing.");
      return;
    }
    // Open in the click event, before async work, so popup blockers don't
    // prevent normal printing. Download remains available as a fallback.
    const preview = print ? window.open("", "_blank") : null;
    if (preview) {
      preview.opener = null;
      preview.document.title = "Preparing Drive Max print materials";
      preview.document.body.textContent = "Preparing your PDF…";
    }
    generating.current = true;
    setWorking(true);
    try {
      if (draft.buyersGuide) {
        const terms = guideTermsSchema.parse(draft);
        if (JSON.stringify(terms) !== savedGuide.current) {
          await saveGuide(
            {
              scope,
              id: target,
              revision,
              terms,
              reason:
                reason.trim() ||
                (savedGuide.current
                  ? "Revised for printed Buyers Guide"
                  : "Initial printed Buyers Guide"),
            },
            demo,
          );
          savedGuide.current = JSON.stringify(terms);
          setRevision(revision + 1);
          onSaved?.();
        }
      }
      const { buildInventoryPrintPdf } = await import(
        "../lib/inventory-print-pdf"
      );
      const bytes = await buildInventoryPrintPdf(publicVehicle.data, draft);
      if (draft.buyersGuide && !demo && !dealId) {
        const guideBytes = await buildInventoryPrintPdf(
          publicVehicle.data,
          guideDraftFromTerms(
            guideTermsSchema.parse(draft),
            Number(draft.price),
          ),
        );
        await uploadDocument(
          new File(
            [Uint8Array.from(guideBytes)],
            `Buyers-Guide-${vehicle.stock_number}-${draft.guideLanguage ?? "en"}.pdf`,
            { type: "application/pdf" },
          ),
          {
            inventory_id: vehicle.id,
            opportunity_id: null,
            customer_id: null,
            kind: "other",
            document_date: dayKey(),
            notes:
              "Buyers Guide prepared for lot display. Verify physical posting on the vehicle.",
          },
        );
      }
      const blob = new Blob([Uint8Array.from(bytes)], {
        type: "application/pdf",
      });
      const url = URL.createObjectURL(blob);
      if (preview && !preview.closed) {
        preview.location.href = url;
        setNotice(
          draft.titleApplication
            ? "Your editable PDF is open in a new tab. Adjust the title application fields, then use the PDF viewer’s Print button."
            : "Your PDF is open in a new tab. Use the PDF viewer’s Print button.",
        );
      } else {
        const link = document.createElement("a");
        link.href = url;
        link.download = printMaterialsFilename(publicVehicle.data, parsed.data);
        document.body.appendChild(link);
        link.click();
        link.remove();
        setNotice(
          print
            ? "The PDF was downloaded. Open it to print, or allow popups and try again."
            : "Your PDF has been downloaded.",
        );
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 300000);
    } catch (cause) {
      preview?.close();
      setError(
        cause instanceof Error
          ? cause.message
          : "The PDF could not be prepared. Please try again.",
      );
    } finally {
      generating.current = false;
      setWorking(false);
    }
  }

  return (
    <Modal
      title={
        onHistoricalReview
          ? "Review historical Guide against the originals"
          : dealId
            ? "Review negotiated Buyers Guide"
            : "Print materials"
      }
      subtitle={`${vehicleName(vehicle)} · Stock ${vehicle.stock_number}`}
      onClose={() => {
        if (!generating.current) onClose();
      }}
      wide
    >
      <div className="inventory-print">
        <p className="inventory-print-intro">
          Review the vehicle and warranty terms. Save approved terms to use them
          in the deal paperwork.
        </p>
        <fieldset
          disabled={working || lookingUp}
          className="inventory-print-fields"
        >
          <legend className="sr-only">Print material options</legend>
          <div hidden={!!dealId}>
            <div className="inventory-print-choices">
              <label className={draft.sticker ? "selected" : ""}>
                <input
                  type="checkbox"
                  checked={draft.sticker}
                  onChange={(e) => change("sticker", e.target.checked)}
                  aria-label="Window sticker"
                />
                <FileText size={23} />
                <span>
                  <strong>Window sticker</strong>
                  <small>
                    Dealer branding, vehicle details and asking price. One
                    portrait page.
                  </small>
                </span>
              </label>
              <label className={draft.buyersGuide ? "selected" : ""}>
                <input
                  type="checkbox"
                  checked={draft.buyersGuide}
                  onChange={(e) => change("buyersGuide", e.target.checked)}
                  aria-label="Buyers Guide"
                />
                <ShieldCheck size={23} />
                <span>
                  <strong>Buyers Guide</strong>
                  <small>
                    Editable warranty terms on the official FTC form. Front and
                    back.
                  </small>
                </span>
              </label>
              <label
                className={
                  draft.titleApplication
                    ? "selected inventory-title-choice"
                    : "inventory-title-choice"
                }
              >
                <input
                  type="checkbox"
                  checked={draft.titleApplication ?? false}
                  onChange={(e) => change("titleApplication", e.target.checked)}
                  aria-label="Title application — title only"
                />
                <FileText size={23} />
                <span>
                  <strong>Title application — title only</strong>
                  <small>
                    Editable NC MVR-1 with Drive Max Used Cars LLC as the owner.
                    One page.
                  </small>
                </span>
              </label>
            </div>

            {draft.titleApplication && (
              <InventoryTitleApplication
                value={draft.titleDetails ?? defaultInventoryTitle(vehicle)}
                onChange={(value) => change("titleDetails", value)}
              />
            )}
          </div>
          {draft.sticker && (
            <section
              className="inventory-print-section"
              aria-labelledby="sticker-settings-title"
            >
              <div className="inventory-print-section-head">
                <h3 id="sticker-settings-title">Window sticker</h3>
                <span>
                  {Number.isFinite(total) ? money(total) : "—"} total asking
                  price
                </span>
              </div>
              <div className="inventory-print-grid">
                <label>
                  Vehicle price
                  <input
                    aria-label="Window sticker vehicle price"
                    type="number"
                    min="0.01"
                    max="1000000"
                    step="0.01"
                    value={draft.price}
                    onChange={(e) => change("price", e.target.value)}
                  />
                </label>
                <label>
                  Dealer administration fee
                  <input
                    aria-label="Window sticker administration fee"
                    type="number"
                    min="0"
                    max="10000"
                    step="0.01"
                    value={draft.administrationFee}
                    onChange={(e) =>
                      change("administrationFee", e.target.value)
                    }
                  />
                </label>
              </div>
              <p className="inventory-print-help">
                The printed total includes the administration fee. Tax, title,
                registration and optional products are excluded.
              </p>
              <label>
                Vehicle highlights{" "}
                <small>
                  Optional — include only features you have confirmed.
                </small>
                <textarea
                  aria-label="Vehicle highlights"
                  rows={3}
                  maxLength={500}
                  value={draft.highlights}
                  onChange={(e) => change("highlights", e.target.value)}
                  placeholder="Example: Leather seating, heated front seats, backup camera"
                />
              </label>
              <StickerSpecifications
                vehicle={vehicle}
                specs={draft.specifications ?? emptyStickerSpecs()}
                onBusy={setLookingUp}
                onChange={(update) =>
                  setDraft((previous) => ({
                    ...previous,
                    specifications: update(
                      previous.specifications ?? emptyStickerSpecs(),
                    ),
                  }))
                }
              />
            </section>
          )}

          {draft.buyersGuide && (
            <section
              className="inventory-print-section"
              aria-labelledby="guide-settings-title"
            >
              <div className="inventory-print-section-head">
                <h3 id="guide-settings-title">Buyers Guide</h3>
                <span>
                  {dealId ? "Negotiated terms" : "Terms for this stock unit"}
                </span>
              </div>
              {guideError && (
                <p role="alert">
                  {guideError}{" "}
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => reload((n) => n + 1)}
                  >
                    Retry
                  </button>
                </p>
              )}
              <label>
                Buyers Guide language
                <select
                  value={draft.guideLanguage ?? "en"}
                  onChange={(e) =>
                    change("guideLanguage", e.target.value as "en" | "es")
                  }
                >
                  <option value="en">English</option>
                  <option value="es">Español</option>
                </select>
              </label>
              {draft.warranty === "dealer" && draft.guideLanguage === "es" && (
                <div className="inventory-print-grid">
                  <label>
                    Sistemas cubiertos
                    <textarea
                      value={draft.systemsEs}
                      onChange={(e) => change("systemsEs", e.target.value)}
                      maxLength={600}
                    />
                  </label>
                  <label>
                    Duración
                    <textarea
                      value={draft.durationEs}
                      onChange={(e) => change("durationEs", e.target.value)}
                      maxLength={200}
                    />
                  </label>
                </div>
              )}
              <label>
                Reason for saved terms
                <input
                  placeholder="Initial lot disclosure or negotiated change"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={500}
                />
              </label>
              <button
                type="button"
                className="btn small"
                disabled={
                  guideLoading ||
                  !!guideError ||
                  guideBusy ||
                  reason.trim().length < 3
                }
                onClick={persistGuide}
              >
                {guideBusy
                  ? "Saving…"
                  : dealId
                    ? onHistoricalReview
                      ? "Use reviewed historical terms"
                      : "Save negotiated terms"
                    : "Save terms for this VIN"}
              </button>
              <div className="inventory-print-grid">
                <label>
                  Warranty coverage
                  <select
                    aria-label="Warranty coverage"
                    value={draft.warranty}
                    onChange={(e) =>
                      change(
                        "warranty",
                        e.target.value as PrintMaterialsDraft["warranty"],
                      )
                    }
                  >
                    <option value="dealer">Dealer warranty</option>
                    <option value="as_is">As is — no dealer warranty</option>
                    <option value="implied">Implied warranties only</option>
                  </select>
                </label>
                {draft.warranty === "dealer" && (
                  <label>
                    Dealer warranty type
                    <select
                      aria-label="Dealer warranty type"
                      value={draft.warrantyType}
                      onChange={(e) =>
                        change(
                          "warrantyType",
                          e.target.value as PrintMaterialsDraft["warrantyType"],
                        )
                      }
                    >
                      <option value="limited">Limited warranty</option>
                      <option value="full">Full warranty</option>
                    </select>
                  </label>
                )}
              </div>
              {draft.warranty === "dealer" && (
                <>
                  {draft.warrantyType === "limited" && (
                    <div className="inventory-print-grid">
                      <label>
                        Dealer pays labor (%)
                        <input
                          aria-label="Dealer pays labor (%)"
                          type="number"
                          min="0"
                          max="100"
                          step="0.01"
                          value={draft.labor}
                          onChange={(e) => change("labor", e.target.value)}
                        />
                      </label>
                      <label>
                        Dealer pays parts (%)
                        <input
                          aria-label="Dealer pays parts (%)"
                          type="number"
                          min="0"
                          max="100"
                          step="0.01"
                          value={draft.parts}
                          onChange={(e) => change("parts", e.target.value)}
                        />
                      </label>
                    </div>
                  )}
                  <div className="inventory-print-grid warranty-terms">
                    <label>
                      Systems covered
                      <textarea
                        aria-label="Systems covered"
                        rows={6}
                        maxLength={600}
                        value={draft.systems}
                        onChange={(e) => change("systems", e.target.value)}
                      />
                    </label>
                    <label>
                      Warranty duration
                      <textarea
                        aria-label="Warranty duration"
                        rows={6}
                        maxLength={200}
                        value={draft.duration}
                        onChange={(e) => change("duration", e.target.value)}
                      />
                    </label>
                  </div>
                  <p className="inventory-print-help">
                    Defaults match Drive Max’s written limited warranty: 14 days
                    or 500 miles, whichever occurs first; 100% of covered parts
                    and labor; no deductible. Keep any changes consistent with
                    the separate written warranty.
                  </p>
                </>
              )}
              <label className="inventory-print-check service-contract">
                <input
                  type="checkbox"
                  checked={draft.serviceContract}
                  onChange={(e) => change("serviceContract", e.target.checked)}
                  aria-label="Service contract available"
                />
                <span>
                  <strong>Service contract available</strong>
                  <small>Available for an extra charge.</small>
                </span>
              </label>
              <details className="inventory-print-details">
                <summary>Other warranty coverage</summary>
                {(
                  [
                    [
                      "manufacturerWarranty",
                      "Manufacturer’s warranty still applies",
                    ],
                    [
                      "manufacturerUsedWarranty",
                      "Manufacturer’s used vehicle warranty applies",
                    ],
                    [
                      "otherUsedWarranty",
                      "Other used vehicle warranty applies",
                    ],
                  ] as const
                ).map(([key, label]) => (
                  <label className="inventory-print-check" key={key}>
                    <input
                      type="checkbox"
                      checked={draft[key]}
                      onChange={(e) => change(key, e.target.checked)}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </details>
            </section>
          )}

          {(draft.sticker || draft.buyersGuide) && (
            <details className="inventory-print-details dealer-details">
              <summary>Dealer information & complaints contact</summary>
              <div className="inventory-print-grid">
                {(
                  [
                    ["dealerName", "Dealer name", 100],
                    ["address", "Dealer address", 150],
                    ["phone", "Dealer phone", 40],
                    ["email", "Dealer email", 100],
                    ["website", "Dealer website", 100],
                    [
                      "complaintsContact",
                      "Complaints contact name or position",
                      120,
                    ],
                  ] as const
                ).map(([key, label, max]) => (
                  <label key={key}>
                    {label}
                    <input
                      aria-label={label}
                      value={draft[key]}
                      maxLength={max}
                      onChange={(e) => change(key, e.target.value)}
                    />
                  </label>
                ))}
              </div>
            </details>
          )}
        </fieldset>
        <div className="inventory-print-instructions">
          <Printer size={19} />
          <p>
            {printMaterialsInstructions({
              ...draft,
              titleApplication: draft.titleApplication ?? false,
            })}{" "}
            Use US Letter paper at actual size (100%).
          </p>
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="inventory-print-notice" role="status">
            {notice}
          </p>
        )}
        <div className="inventory-print-footer">
          <button
            type="button"
            className="btn"
            disabled={working}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn"
            disabled={
              working || lookingUp || !anySelected || !!onHistoricalReview
            }
            onClick={() => void output(false)}
          >
            <Download size={16} /> Download PDF
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={
              working || lookingUp || !anySelected || !!onHistoricalReview
            }
            onClick={() => void output(true)}
          >
            <Printer size={16} />
            {working ? "Preparing…" : "Preview / print"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
