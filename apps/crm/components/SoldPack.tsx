"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { deliveryChecks } from "../lib/sales-work";
import {
  Download,
  Printer,
  Save,
  X,
  ChevronLeft,
  ChevronRight,
  FileText,
} from "lucide-react";
import {
  type Workspace,
  type Customer,
  type Opportunity,
  type Command,
  opportunityCustomer,
  opportunityOpen,
} from "../lib/model";
import {
  documentContext,
  agreedSettlementField,
  fieldKey,
  formValues,
  soldPackForms,
  selectedPrintForms,
  type SoldPackVariant,
  mvr2Form,
  sharedPrintFields,
  type FormTemplate,
  type Paperwork,
  type PaperValues,
  type FormField,
} from "../lib/documents";
import {
  defaultGuideTerms,
  getGuide,
  saveGuide,
  guideTermsSchema,
  guideDraftFromTerms,
  standardWrittenWarranty,
  type GuideTerms,
} from "../lib/buyers-guide";
import { printVehicleSchema } from "../lib/inventory-print";
import { jacketFiles } from "../lib/jacket-files";
import { jacketQuote } from "../lib/deal-jacket";
import { fiSelectionMatches } from "../lib/fi-menu";
import {
  collectionFormsQuote,
  proposedCollectionTerms,
} from "../lib/collection-forms";
import { canDesk } from "../lib/permissions";
import { FIMenuPrint } from "./FIMenuPrint";
import { PrintDocument } from "./PrintDocument";
import { RetailInstallmentSigning } from "./RetailInstallmentSigning";
import InventoryPrintMaterials from "./InventoryPrintMaterials";
import { uploadDocument } from "../lib/document-upload";
import { dayKey } from "../lib/model";
import { buildSoldPack, buildMvr2 } from "../lib/pdf-output";
import { appendLicenseCopies } from "../lib/license-print";
import {
  customerLicense,
  licenseImageUrl,
} from "../lib/customer-license-client";
import type { SavedLicense } from "../lib/license-scan";
import {
  customerInsurance,
  insuranceImageUrl,
} from "../lib/customer-insurance-client";
import type { SavedInsuranceCard } from "../lib/insurance-scan";
import { titleFormCatalog } from "../lib/title-form-catalog";
const cache = new Map<string, Promise<Uint8Array>>();
function template(f: FormTemplate) {
  let p = cache.get(f.id);
  if (!p) {
    p = fetch("/api/forms/" + encodeURIComponent(f.id))
      .then(async (r) => {
        if (!r.ok) throw new Error("Unable to load " + f.title);
        return new Uint8Array(await r.arrayBuffer());
      })
      .catch((e) => {
        cache.delete(f.id);
        throw e;
      });
    cache.set(f.id, p);
  }
  return p.then((b) => b.slice());
}
function PdfPage({
  form,
  values,
  context,
  onField,
  section,
  pageIndex,
}: {
  form: FormTemplate;
  values: PaperValues;
  context: PaperValues;
  onField: (f: FormField, v: string | boolean) => void;
  section: number;
  pageIndex: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null),
    [error, setError] = useState(""),
    [ready, setReady] = useState(false),
    page = form.pages[pageIndex];
  useEffect(() => {
    let canceled = false;
    let cleanup: (() => void) | undefined;
    setReady(false);
    setError("");
    (async () => {
      const pdfjs = await import("pdfjs-dist");
      pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      const task = pdfjs.getDocument({
        data: await template(form),
        standardFontDataUrl: "/pdf-standard-fonts/",
      });
      cleanup = () => {
        void task.destroy();
      };
      const pdf = await task.promise;
      if (canceled) return;
      const p = await pdf.getPage(pageIndex + 1),
        viewport = p.getViewport({ scale: 1.75 }),
        el = canvas.current;
      if (!el || canceled) return;
      el.width = viewport.width;
      el.height = viewport.height;
      await p.render({
        canvas: el,
        viewport,
        annotationMode: pdfjs.AnnotationMode.DISABLE,
      }).promise;
      if (!canceled) setReady(true);
    })().catch((e) => {
      if (!canceled)
        setError(
          e instanceof Error ? e.message : "Unable to display this form.",
        );
    });
    return () => {
      canceled = true;
      cleanup?.();
    };
  }, [form, pageIndex]);
  return (
    <div className="pdf-preview-wrap">
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {!ready && !error && <p className="pdf-loading">Loading {form.title}…</p>}
      <div
        className="pdf-sheet"
        style={{ aspectRatio: `${page.width}/${page.height}` }}
      >
        <canvas ref={canvas} />
        {ready && (
          <div className="pdf-fields">
            {page.fields
              .filter((f) => !f.section || f.section === section)
              .map((f) => {
                const style = {
                  left: `${(f.x / page.width) * 100}%`,
                  top: `${(f.y / page.height) * 100}%`,
                  width: `${(f.width / page.width) * 100}%`,
                  height: `${(f.height / page.height) * 100}%`,
                  fontSize: `${(Math.min(f.fontSize, Math.max(5, f.height - 3)) / page.width) * 100}cqw`,
                };
                const readOnly = agreedSettlementField(form, f, context);
                const label = `${form.title}: ${f.label}`;
                return f.type === "checkbox" ? (
                  <input
                    key={fieldKey(f)}
                    type="checkbox"
                    style={style}
                    checked={values[fieldKey(f)] === true}
                    aria-label={label}
                    title={f.label}
                    onChange={(e) => onField(f, e.target.checked)}
                  />
                ) : f.multiline ? (
                  <textarea
                    key={fieldKey(f)}
                    style={style}
                    value={String(values[fieldKey(f)] ?? "")}
                    aria-label={label}
                    title={f.label}
                    maxLength={2000}
                    onChange={(e) => onField(f, e.target.value)}
                  />
                ) : (
                  <input
                    key={fieldKey(f)}
                    type="text"
                    readOnly={readOnly}
                    style={style}
                    value={String(values[fieldKey(f)] ?? "")}
                    aria-label={label}
                    title={readOnly ? "From agreed in-house proposal" : f.label}
                    maxLength={500}
                    onChange={(e) => onField(f, e.target.value)}
                  />
                );
              })}
          </div>
        )}
      </div>
    </div>
  );
}
export function SoldPack({
  workspace,
  customer,
  opportunity: o,
  mode,
  variant = "without-trade",
  formIds,
  titleCaseId,
  demo,
  busy,
  run,
  onClose,
}: {
  workspace: Workspace;
  customer: Customer;
  opportunity: Opportunity;
  mode: "pack" | "mvr2";
  variant?: SoldPackVariant;
  formIds?: readonly string[];
  titleCaseId?: string;
  demo: boolean;
  busy: boolean;
  run: (c: Command, message?: string) => Promise<{ ok: boolean }>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    [index, setIndex] = useState(0),
    [pageIndex, setPageIndex] = useState(0),
    [paperwork, setPaperwork] = useState<Paperwork>(() =>
      structuredClone(o.paperwork ?? {}),
    ),
    [revision, setRevision] = useState(o.paperwork_revision),
    [dirty, setDirty] = useState(false),
    [working, setWorking] = useState(false),
    [error, setError] = useState(""),
    [showSelection, setShowSelection] = useState(false),
    [showShared, setShowShared] = useState(false),
    [confirmClose, setConfirmClose] = useState(false),
    [archivePacket, setArchivePacket] = useState(!demo),
    [includeLicenses, setIncludeLicenses] = useState(true),
    [licenses, setLicenses] = useState<
      { name: string; license: SavedLicense }[]
    >([]),
    [licenseError, setLicenseError] = useState(""),
    [licenseLoading, setLicenseLoading] = useState(mode === "pack" && !formIds),
    [licenseRetry, setLicenseRetry] = useState(0);
  const licenseCustomerIds = [customer.id, o.co_buyer_id].filter(
    (id): id is string => !!id,
  );
  const licenseKey = licenseCustomerIds.join(":");
  const [includeInsurance, setIncludeInsurance] = useState(true),
    [insuranceCard, setInsuranceCard] = useState<SavedInsuranceCard | null>(
      null,
    ),
    [insuranceLoading, setInsuranceLoading] = useState(
      mode === "pack" && !formIds,
    ),
    [insuranceError, setInsuranceError] = useState(""),
    [insuranceRetry, setInsuranceRetry] = useState(0);
  const fullPack = mode === "pack" && !formIds;
  const financingQuote = fullPack
    ? collectionFormsQuote(o, workspace.quotes)
    : null;
  const candidate = fullPack ? jacketQuote(o, workspace.quotes) : null;
  const agreed = !!o.agreed_quote_id && candidate?.id === o.agreed_quote_id;
  const deskAccess =
    fullPack &&
    canDesk(workspace.member.role) &&
    customer.id === o.customer_id &&
    customer.org_id === o.org_id;
  const selectionQuote =
    deskAccess &&
    (o.status === "sold" || (opportunityOpen(o) && agreed)) &&
    candidate?.opportunity_id === o.id &&
    candidate.customer_id === customer.id &&
    candidate.org_id === o.org_id &&
    fiSelectionMatches(candidate.values)
      ? candidate
      : null;
  const needsAgreement = fullPack && opportunityOpen(o) && !agreed;
  const closed = !opportunityOpen(o);
  const [guide, setGuide] = useState<GuideTerms | null>(null),
    [guideBusy, setGuideBusy] = useState(fullPack),
    [guideError, setGuideError] = useState(""),
    [guideVersion, reloadGuide] = useState(0),
    [editGuide, setEditGuide] = useState(false),
    [writtenWarranty, setWrittenWarranty] = useState(""),
    [correction, setCorrection] = useState(false),
    [correctionReason, setCorrectionReason] = useState("");
  const signedJacket = workspace.title_cases?.find(
    (c) =>
      c.opportunity_id === o.id &&
      workspace.sales?.some((s) => s.id === c.sale_id && s.status === "sold"),
  )?.signed_jacket_file_id;
  const dealFiles = jacketFiles(
    workspace,
    o.id,
    workspace.sales?.find(
      (s) => s.opportunity_id === o.id && s.status === "sold",
    )?.id,
  );
  const archive = dealFiles
    .filter(
      (f) => f.opportunity_id === o.id && ["signed", "packet"].includes(f.kind),
    )
    .sort(
      (a, b) =>
        Number(b.id === signedJacket) - Number(a.id === signedJacket) ||
        Number(b.kind === "signed") - Number(a.kind === "signed") ||
        b.created_at.localeCompare(a.created_at),
    );
  const [historicalReview, setHistoricalReview] = useState(false);
  const originalOnly =
    fullPack &&
    closed &&
    !correction &&
    (archive.length > 0 || (!guide && !guideBusy));
  const stock = workspace.inventory.find((v) => v.id === o.inventory_id);
  const closingTime = closed
    ? (o.closed_at ??
      workspace.sales?.find(
        (s) => s.opportunity_id === o.id && s.status === "sold",
      )?.created_at ??
      null)
    : null;
  useEffect(() => {
    if (!fullPack) return;
    let active = true;
    setGuideBusy(true);
    setGuideError("");
    getGuide("deal", o.id, demo)
      .then(async (g) => {
        const record =
          demo && !g.terms && o.inventory_id && !closed
            ? await getGuide("stock", o.inventory_id, true)
            : g;
        if (active)
          setGuide(
            record.terms ?? (demo && closed ? defaultGuideTerms() : null),
          );
      })
      .catch((e) => {
        if (active) setGuideError(e.message);
      })
      .finally(() => {
        if (active) setGuideBusy(false);
      });
    return () => {
      active = false;
    };
  }, [fullPack, o.id, o.inventory_id, demo, closed, guideVersion]);
  const reviewedGuide = guide ?? defaultGuideTerms();
  const customWarranty =
    reviewedGuide.warranty === "dealer" &&
    !standardWrittenWarranty(reviewedGuide);
  const writtenFiles = dealFiles.filter(
    (f) =>
      f.opportunity_id === o.id &&
      /\.pdf$/i.test(f.name) &&
      ["signed", "other", "packet"].includes(f.kind),
  );
  const savedPolicy =
    o.status === "sold" || o.status === "lost"
      ? o.sale_snapshot?.insurance
      : customer.insurance;
  const policyKey = JSON.stringify(savedPolicy);
  useEffect(() => {
    if (mode !== "pack" || formIds) return;
    const controller = new AbortController();
    setInsuranceLoading(true);
    setInsuranceError("");
    setInsuranceCard(null);
    void customerInsurance(
      customer.id,
      o.id,
      demo,
      savedPolicy,
      controller.signal,
      closingTime,
    )
      .then((card) => {
        if (!controller.signal.aborted) setInsuranceCard(card);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setInsuranceError(
            "The insurance card could not be checked. Retry, or uncheck its copy to print without it.",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setInsuranceLoading(false);
      });
    return () => controller.abort();
  }, [
    customer.id,
    o.id,
    demo,
    mode,
    formIds,
    policyKey,
    insuranceRetry,
    closingTime,
  ]);
  useEffect(() => {
    if (mode !== "pack" || formIds) return;
    if (closed && !closingTime) {
      setLicenses([]);
      setLicenseLoading(false);
      return;
    }
    const controller = new AbortController();
    setLicenseLoading(true);
    setLicenseError("");
    void Promise.all(
      licenseKey.split(":").map(async (id) => {
        const license = await customerLicense(
          id,
          demo,
          controller.signal,
          closingTime,
        );
        return license
          ? { name: id === customer.id ? customer.name : "Co-buyer", license }
          : null;
      }),
    )
      .then((found) => {
        if (!controller.signal.aborted)
          setLicenses(
            found.filter(
              (entry): entry is { name: string; license: SavedLicense } =>
                entry !== null,
            ),
          );
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setLicenseError(
            "License files could not be checked. Retry, or uncheck license copies to print without them.",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLicenseLoading(false);
      });
    return () => controller.abort();
  }, [
    licenseKey,
    closingTime,
    closed,
    customer.id,
    customer.name,
    demo,
    mode,
    formIds,
    licenseRetry,
  ]);
  const missing = deliveryChecks(workspace, o).filter((c) => !c.ready);
  const context = useMemo(
    () => documentContext(workspace, customer, o),
    [workspace, customer, o],
  );
  const manualVehicle = printVehicleSchema.safeParse({
    vin: context["vehicle.vin"],
    year: Number(context["vehicle.year"]),
    make: context["vehicle.make"],
    model: context["vehicle.model_trim"],
    trim: "",
    stock_number: context["vehicle.stock_number"],
    mileage: Number(context["vehicle.mileage"] || 0),
    color: context["vehicle.color"] ?? "",
  });
  const guideVehicle =
    stock ??
    (manualVehicle.success
      ? { ...manualVehicle.data, id: o.id, price: 0 }
      : null);
  const forms = useMemo(() => {
    return mode === "mvr2"
      ? [mvr2Form]
      : formIds?.length
        ? selectedPrintForms(formIds)
        : soldPackForms(variant).filter(
            (f) =>
              f.id !== "warranty" || standardWrittenWarranty(reviewedGuide),
          );
  }, [variant, formIds, mode, reviewedGuide]);
  const form =
      mode === "mvr2" ? mvr2Form : forms[Math.min(index, forms.length - 1)],
    section = Number(paperwork.$mvr2?.section) || 1,
    values = formValues(form, context, paperwork, section);
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  function change(group: string, key: string, value: string | boolean) {
    setPaperwork((p) => ({ ...p, [group]: { ...p[group], [key]: value } }));
    setDirty(true);
  }
  function fieldChange(f: FormField, value: string | boolean) {
    setPaperwork((p) => {
      const group = { ...p[form.id], [fieldKey(f)]: value };
      if (value === true && (f.exclusiveGroup || f.radioGroup))
        for (const other of form.pages.flatMap((p) => p.fields)) {
          if (
            fieldKey(other) !== fieldKey(f) &&
            ((f.exclusiveGroup && other.exclusiveGroup === f.exclusiveGroup) ||
              (f.radioGroup && other.radioGroup === f.radioGroup))
          )
            group[fieldKey(other)] = false;
        }
      return { ...p, [form.id]: group };
    });
    setDirty(true);
  }
  async function save() {
    if (!dirty) return true;
    setError("");
    const result = await run(
      { type: "save_paperwork", opportunity_id: o.id, revision, paperwork },
      "Paperwork corrections saved to this opportunity",
    );
    if (result.ok) {
      setRevision((n) => n + 1);
      setDirty(false);
      return true;
    }
    setError(
      "Paperwork could not be saved. If another person edited this packet, close and reopen it before retrying.",
    );
    return false;
  }
  async function financingPages() {
    if (!financingQuote)
      throw new Error("Select the agreed Drive Max financed proposal.");
    if (demo) {
      const { buildCollectionFormsPdf } = await import(
        "../lib/collection-forms-pdf"
      );
      return buildCollectionFormsPdf(
        proposedCollectionTerms(o, customer, financingQuote),
      );
    }
    const response = await fetch(
      `/api/opportunities/${o.id}/retail-installment?collectionForms=1&quoteId=${financingQuote.id}`,
      { cache: "no-store" },
    );
    if (!response.ok) {
      const result = await response.json().catch(() => null);
      throw new Error(result?.error || "Unable to load the financing forms.");
    }
    return new Uint8Array(await response.arrayBuffer());
  }
  async function openFinancingForms() {
    const title = "Drive Max financing forms";
    const tab = window.open("", "_blank");
    if (!tab) {
      setError(
        "Allow a PDF window to open, then select the form again.",
      );
      return;
    }
    tab.opener = null;
    tab.document.title = title;
    tab.document.body.textContent = "Preparing " + title + "…";
    setWorking(true);
    setError("");
    try {
      const bytes = await financingPages();
      const file = URL.createObjectURL(
        new Blob([new Uint8Array(bytes)], { type: "application/pdf" }),
      );
      tab.location.href = file;
      setTimeout(() => URL.revokeObjectURL(file), 300000);
    } catch (err) {
      tab.close();
      setError(
        err instanceof Error
          ? err.message
          : "Unable to prepare financing forms.",
      );
    } finally {
      setWorking(false);
    }
  }
  async function output(print: boolean, test = false) {
    if (needsAgreement) {
      setError(
        "Select the agreed proposal for this vehicle in Desking before printing the signing packet.",
      );
      return;
    }
    const win = print ? window.open("", "_blank") : null;
    if (win) {
      win.document.title = "Preparing paperwork";
      win.document.body.textContent = "Preparing your PDF…";
    }
    setWorking(true);
    setError("");
    try {
      if (fullPack && (guideBusy || guideError))
        throw Error(guideError || "Loading the saved Buyers Guide.");
      if (
        fullPack &&
        closed &&
        (archive.length > 0 || historicalReview) &&
        (!correction || correctionReason.trim().length < 3)
      )
        throw Error(
          "Open an archived original or enter a reason for generating a new copy.",
        );
      if (fullPack && closed && !guide)
        throw Error(
          "This historical deal has no recorded final Guide. Use the archived originals or file a reviewed correction in the Vault.",
        );
      if (
        fullPack &&
        customWarranty &&
        !writtenFiles.some((f) => f.id === writtenWarranty)
      )
        throw Error(
          "Select the reviewed, matching written warranty PDF from this deal or upload it in the Vault.",
        );
      if (fullPack && !closed && !demo) {
        const current = await getGuide("deal", o.id, false);
        if (
          JSON.stringify(
            guideTermsSchema.parse(current.terms ?? defaultGuideTerms()),
          ) !== JSON.stringify(guideTermsSchema.parse(reviewedGuide))
        )
          throw Error(
            "Buyers Guide terms changed. Close and reopen the packet before printing.",
          );
        if (current.revision === 0 && canDesk(workspace.member.role)) {
          await saveGuide(
            {
              scope: "deal",
              id: o.id,
              revision: current.revision,
              terms: reviewedGuide,
              reason: "Final terms selected for signing packet",
            },
            false,
          );
        }
      }
      if (!(await save())) {
        win?.close();
        return;
      }
      let bytes =
        mode === "pack"
          ? await buildSoldPack(context, paperwork, template, forms)
          : await buildMvr2(context, paperwork, template, test);
      if (fullPack) {
        const v = printVehicleSchema.safeParse({
          vin: context["vehicle.vin"],
          year: Number(context["vehicle.year"]),
          make: context["vehicle.make"],
          model: context["vehicle.model_trim"],
          trim: "",
          stock_number: context["vehicle.stock_number"],
          mileage: Number(context["vehicle.mileage"] || 0),
          color: context["vehicle.color"] ?? "",
        });
        if (!v.success)
          throw Error(
            "Complete the vehicle VIN, stock, year, make and model before generating the final Buyers Guide.",
          );
        const [{ buildInventoryPrintPdf }, { PDFDocument }] = await Promise.all(
          [import("../lib/inventory-print-pdf"), import("pdf-lib")],
        );
        const main = await PDFDocument.load(bytes);
        async function append(input: Uint8Array) {
          const extra = await PDFDocument.load(input);
          for (const page of await main.copyPages(
            extra,
            extra.getPageIndices(),
          ))
            main.addPage(page);
        }
        await append(
          await buildInventoryPrintPdf(
            v.data,
            guideDraftFromTerms(reviewedGuide, 0),
          ),
        );
        if (financingQuote) await append(await financingPages());
        if (customWarranty) {
          const response = await fetch("/api/deal-files/" + writtenWarranty, {
            cache: "no-store",
          });
          if (!response.ok)
            throw Error("Written warranty could not be loaded.");
          await append(new Uint8Array(await response.arrayBuffer()));
        }
        bytes = await main.save();
      }
      if (mode === "pack" && !formIds && includeLicenses) {
        if (licenseLoading || licenseError)
          throw Error(
            "Check the saved license files before printing, or uncheck license copies.",
          );
        const copies = await Promise.all(
          licenses.map(async ({ name, license }) => {
            const response = await fetch(licenseImageUrl(license, demo), {
              cache: "no-store",
            });
            if (!response.ok)
              throw Error(
                "A license photo could not be loaded. Retry, or uncheck license copies.",
              );
            return {
              name,
              capturedAt: license.created_at,
              bytes: new Uint8Array(await response.arrayBuffer()),
            };
          }),
        );
        if (copies.length) bytes = await appendLicenseCopies(bytes, copies);
      }
      if (mode === "pack" && !formIds && includeInsurance) {
        if (insuranceLoading || insuranceError)
          throw Error(
            "Check the saved insurance card before printing, or uncheck its copy.",
          );
        if (insuranceCard) {
          const response = await fetch(insuranceImageUrl(insuranceCard, demo), {
            cache: "no-store",
          });
          if (!response.ok)
            throw Error(
              "The insurance card could not be loaded. Retry, or uncheck its copy.",
            );
          bytes = await appendLicenseCopies(bytes, [
            {
              title: "Insurance card copy",
              name: customer.name,
              capturedAt: insuranceCard.created_at,
              bytes: new Uint8Array(await response.arrayBuffer()),
            },
          ]);
        }
      }
      const blob = new Blob([new Uint8Array(bytes)], {
          type: "application/pdf",
        }),
        url = URL.createObjectURL(blob);
      if (mode === "pack" && archivePacket && !demo) {
        try {
          if (titleCaseId) {
            const file = new File(
              [blob],
              `Drive-Max-DMV-${formIds?.length === 1 ? formIds[0] : "Packet"}-${dayKey()}.pdf`,
              { type: "application/pdf" },
            );
            const saved = await uploadDocument(file, {
              customer_id: customer.id,
              opportunity_id: o.id,
              inventory_id: null,
              kind: "title",
              document_date: dayKey(),
              notes:
                "Generated DMV paperwork; review and obtain required signatures.",
            });
            const linked = await run(
              {
                type: "attach_title_document",
                id: titleCaseId,
                file_id: saved.id,
                purpose: "supporting",
              },
              "DMV copy archived",
            );
            if (!linked.ok)
              throw Error(
                "The PDF is saved in Document Vault. Attach it from the title file’s Documents tab, or uncheck archive to print without another copy.",
              );
          } else {
            await uploadDocument(
              new File(
                [blob],
                `Drive-Max-${formIds ? "DMV" : "Sold-Pack-" + variant}-${new Date().toISOString().slice(0, 10)}.pdf`,
                { type: "application/pdf" },
              ),
              {
                customer_id: customer.id,
                opportunity_id: o.id,
                inventory_id: null,
                kind: "packet",
                document_date: dayKey(),
                notes:
                  closed && (archive.length > 0 || historicalReview)
                    ? "Corrected generated packet. Reason: " +
                      correctionReason.trim()
                    : "Generated signing packet with final Buyers Guide and selected identity and insurance copies. Signed originals are filed separately.",
              },
            );
          }
        } catch (e) {
          URL.revokeObjectURL(url);
          throw e;
        }
      }
      if (win) {
        win.location.href = url;
      } else {
        const a = document.createElement("a");
        a.href = url;
        a.download = `Drive-Max-${mode === "pack" ? (formIds ? "DMV" : "Sold-Pack-" + variant) : test ? "MVR2-Alignment-Test" : "MVR2-Text-Only"}-${o.id.slice(0, 8)}.pdf`;
        a.click();
      }
      setTimeout(() => URL.revokeObjectURL(url), 300000);
    } catch (e) {
      win?.close();
      setError(e instanceof Error ? e.message : "Unable to prepare the PDF.");
    } finally {
      setWorking(false);
    }
  }
  const disabled = busy || working;
  function close() {
    if (dirty) setConfirmClose(true);
    else onClose();
  }
  return (
    <dialog
      ref={dialog}
      className="paperwork-modal"
      aria-label={
        mode === "pack"
          ? formIds
            ? "DMV document preview"
            : "Sold pack preview"
          : "MVR-2 print preview"
      }
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        close();
      }}
    >
      <header className="paperwork-head">
        <div>
          <span className="eyebrow">
            {mode === "pack"
              ? formIds
                ? "DMV PAPERWORK"
                : `SOLD ${variant === "with-trade" ? "WITH TRADE" : "WITHOUT TRADE"}`
              : "PREPRINTED FORM"}
          </span>
          <h2>
            {mode === "pack" ? "Review, then print." : "MVR-2 text overlay"}
          </h2>
          <p>
            {customer.name} · {o.title} ·{" "}
            {opportunityOpen(o)
              ? "Working opportunity"
              : "Closed deal snapshot"}
          </p>
        </div>
        <button
          className="icon-btn"
          aria-label="Close paperwork preview"
          onClick={close}
        >
          <X size={20} />
        </button>
      </header>
      {(financingQuote || selectionQuote) && (
        <section className="print-preflight">
          {financingQuote && (
            <>
              <h3>Drive Max financing forms</h3>
              <p>
                Give each buyer the optional Easy Pay debit form and the required
                property-access authorization for vehicle recovery. Leave the appointment
                page unsigned unless the buyer arranges a voluntary handoff after default.
              </p>
            </>
          )}
          <div className="ops-actions">
            {selectionQuote && (
              <button
                className="btn small"
                type="button"
                disabled={disabled}
                onClick={() => setShowSelection(true)}
              >
                <FileText size={15} /> Print F&amp;I selection sheet
              </button>
            )}
            {deskAccess && financingQuote && (
              <RetailInstallmentSigning
                key={o.id + ":" + financingQuote.id}
                opportunity={o}
                customer={customer}
                quote={financingQuote}
                representative={workspace.member.name}
                demo={demo}
                compact
              />
            )}
            {financingQuote && (
              <button
                className="btn small"
                type="button"
                disabled={disabled}
                onClick={openFinancingForms}
              >
                <FileText size={15} /> Open financing forms separately
              </button>
            )}
          </div>
        </section>
      )}
      {showSelection && selectionQuote && (
        <PrintDocument onClose={() => setShowSelection(false)}>
          <FIMenuPrint
            quote={selectionQuote}
            customer={opportunityCustomer(customer, o)}
            dealership={workspace.org.name}
            acceptance
          />
        </PrintDocument>
      )}
      {fullPack && closed && (
        <section className="print-preflight">
          <h3>Reprint archived paperwork</h3>
          {archive.length ? (
            archive.map((f) => (
              <p key={f.id}>
                <a
                  href={`/api/deal-files/${f.id}?view=inline`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {f.id === signedJacket
                    ? "Complete signed deal jacket"
                    : f.kind === "signed"
                      ? "Signed original"
                      : "Generated packet"}{" "}
                  · {f.name}
                </a>{" "}
                · {f.created_at.slice(0, 10)}
              </p>
            ))
          ) : (
            <p>
              No archived signed file or generated packet is attached to this
              deal.
            </p>
          )}
          {!correction && guide && archive.length > 0 && (
            <button
              type="button"
              className="btn small"
              onClick={() => setCorrection(true)}
            >
              Generate corrected copy
            </button>
          )}
          {!guide && !guideBusy && !guideError && (
            <div>
              <p>
                Historical Guide terms were not recorded. Check the original
                file before reconstructing this packet.
              </p>
              {canDesk(workspace.member.role) && guideVehicle && (
                <button
                  className="btn small"
                  onClick={() => {
                    setHistoricalReview(true);
                    setEditGuide(true);
                  }}
                >
                  Review historical terms for a corrected copy
                </button>
              )}
            </div>
          )}
          {correction && (
            <label>
              Correction reason
              <input
                value={correctionReason}
                maxLength={500}
                onChange={(e) => setCorrectionReason(e.target.value)}
              />
            </label>
          )}
        </section>
      )}
      {fullPack && !originalOnly && (
        <section className="print-preflight">
          <strong>Final Buyers Guide</strong>
          {needsAgreement && (
            <p role="status">
              Draft preview. Select the agreed proposal for this vehicle in
              Desking to enable the signing packet.
            </p>
          )}
          <p>
            {guideBusy
              ? "Reading saved terms…"
              : guideError ||
                `${reviewedGuide.guideLanguage === "es" ? "Español" : "English"} · ${reviewedGuide.warranty === "dealer" ? reviewedGuide.warrantyType + " dealer warranty" : reviewedGuide.warranty === "as_is" ? "As is" : "Implied warranties only"}`}
          </p>
          {guideError && (
            <button
              type="button"
              className="btn small"
              onClick={() => reloadGuide((n) => n + 1)}
            >
              Retry loading Guide
            </button>
          )}
          {!closed && canDesk(workspace.member.role) && guideVehicle && (
            <button
              type="button"
              className="btn small"
              onClick={() => setEditGuide(true)}
            >
              Review negotiated Guide terms
            </button>
          )}
          {customWarranty && (
            <label>
              Matching written warranty PDF
              <select
                value={writtenWarranty}
                onChange={(e) => setWrittenWarranty(e.target.value)}
              >
                <option value="">Select a reviewed deal file…</option>
                {writtenFiles.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </section>
      )}
      {editGuide && guideVehicle && (
        <InventoryPrintMaterials
          vehicle={guideVehicle}
          onHistoricalReview={
            historicalReview
              ? (terms, reason) => {
                  setGuide(terms);
                  setCorrection(true);
                  setCorrectionReason(reason);
                }
              : undefined
          }
          dealId={o.id}
          demo={demo}
          onSaved={() => reloadGuide((n) => n + 1)}
          onClose={() => setEditGuide(false)}
        />
      )}
      {mode === "pack" && !originalOnly && (
        <div className="print-preflight">
          <strong>Delivery review</strong>
          <p>
            {missing.length
              ? `Profile information to review: ${missing.map((c) => c.label).join("; ")}. Packet overrides may already contain your corrections.`
              : "Buyer, vehicle, saved figures, insurance and trade information are present. Review disclosures and signatures before delivery."}
          </p>
          {!demo && (
            <label className="check-line">
              <input
                type="checkbox"
                checked={archivePacket}
                onChange={(e) => setArchivePacket(e.target.checked)}
              />
              Archive this exact PDF in the customer's Delivery → Deal file when
              printed or downloaded
            </label>
          )}
          {!formIds && (
            <div className="license-pack-review">
              <label className="check-line">
                <input
                  type="checkbox"
                  checked={includeLicenses}
                  disabled={working}
                  onChange={(e) => setIncludeLicenses(e.target.checked)}
                />
                Include saved driver license copies with this sold pack
                {licenseLoading
                  ? " · Checking…"
                  : ` · ${licenses.length} available`}
              </label>
              <div className="license-pack-files">
                {licenses.map(({ name, license }) => (
                  <a
                    key={license.id}
                    href={licenseImageUrl(license, demo)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    View {name === "Co-buyer" ? "co-buyer" : "buyer"} license ·{" "}
                    {new Date(license.created_at).toLocaleDateString("en-US", {
                      timeZone: "America/New_York",
                    })}
                  </a>
                ))}
              </div>
              {licenseError && (
                <p className="form-error" role="alert">
                  {licenseError}{" "}
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => setLicenseRetry((n) => n + 1)}
                  >
                    Retry license check
                  </button>
                </p>
              )}
              <label className="check-line">
                <input
                  type="checkbox"
                  checked={includeInsurance}
                  disabled={working}
                  onChange={(e) => setIncludeInsurance(e.target.checked)}
                />{" "}
                Include saved insurance card with this sold pack
                {insuranceLoading
                  ? " · Checking…"
                  : insuranceCard
                    ? " · 1 available"
                    : " · No card matching this deal's policy"}
              </label>
              {insuranceCard && (
                <a
                  href={insuranceImageUrl(insuranceCard, demo)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  View insurance card · {insuranceCard.insurance_values.company}
                </a>
              )}
              {insuranceError && (
                <p className="form-error" role="alert">
                  {insuranceError}{" "}
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => setInsuranceRetry((n) => n + 1)}
                  >
                    Retry insurance check
                  </button>
                </p>
              )}
            </div>
          )}
        </div>
      )}
      {error && (
        <p className="form-error paperwork-alert" role="alert">
          {error}
        </p>
      )}
      <div hidden={originalOnly}>
        <div className="paperwork-toolbar">
          <button
            className="btn small"
            disabled={disabled || !dirty}
            onClick={save}
          >
            <Save size={15} />
            {dirty ? "Save corrections" : "Corrections saved"}
          </button>
          <button
            className="btn small"
            onClick={() => setShowShared(!showShared)}
          >
            Shared print details
          </button>
          <span className="paperwork-spacer" />
          <button
            className="btn small"
            disabled={disabled}
            onClick={() => output(false)}
          >
            <Download size={15} />
            Download PDF
          </button>
          {mode === "mvr2" && (
            <button
              className="btn small"
              disabled={disabled}
              onClick={() => output(true, true)}
            >
              Plain-paper test
            </button>
          )}
          <button
            className="btn primary small"
            disabled={disabled}
            onClick={() => output(true)}
          >
            <Printer size={15} />
            {working
              ? "Preparing…"
              : mode === "pack"
                ? "Open printable PDF"
                : "Print text only"}
          </button>
        </div>
        {confirmClose && (
          <div className="paperwork-unsaved">
            <p>You have unsaved corrections.</p>
            <button
              className="btn small"
              onClick={() => setConfirmClose(false)}
            >
              Keep editing
            </button>
            <button className="btn small" onClick={onClose}>
              Discard changes
            </button>
            <button
              className="btn primary small"
              disabled={disabled}
              onClick={async () => {
                if (await save()) onClose();
              }}
            >
              Save and close
            </button>
          </div>
        )}
        {showShared && (
          <section className="shared-print-details">
            <p>
              These values fill matching fields across the packet. A correction
              made directly on a form takes priority. Saved only with this
              opportunity’s paperwork.
            </p>
            <div className="form-grid">
              {sharedPrintFields.map(([key, label]) => (
                <label key={key}>
                  {label}
                  <input
                    value={String(
                      paperwork.$common?.[key] ?? context[key] ?? "",
                    )}
                    onChange={(e) => change("$common", key, e.target.value)}
                    maxLength={250}
                  />
                </label>
              ))}
            </div>
          </section>
        )}
        <div className="paperwork-layout">
          <aside className="paperwork-sidebar">
            {mode === "pack" ? (
              <>
                <span className="eyebrow">
                  {forms.length} FORMS · IN PRINT ORDER
                </span>
                <nav aria-label={titleCaseId ? "DMV forms" : "Sold pack forms"}>
                  {forms.map((f, i) => (
                    <button
                      key={f.id}
                      className={i === index ? "selected" : ""}
                      onClick={() => {
                        setIndex(i);
                        setPageIndex(0);
                      }}
                      aria-current={i === index ? "page" : undefined}
                    >
                      <span>{String(i + 1).padStart(2, "0")}</span>
                      {f.title}
                    </button>
                  ))}
                </nav>
                <p>
                  Click the highlighted fields to edit. Signatures and notarial
                  sections stay blank for execution.
                </p>
                {forms.some((f) => f.id === "MVR-6TT") && (
                  <p>
                    MVR-6TT is Title in Transit and applies when the original
                    title is unavailable. Review certifications and omit any
                    inapplicable pages in the print dialog.
                  </p>
                )}
                {form.source?.url && (
                  <p>
                    <a href={form.source.url} target="_blank" rel="noreferrer">
                      Official blank PDF
                    </a>
                  </p>
                )}
              </>
            ) : (
              <>
                <h3>Printer alignment</h3>
                <label>
                  Reassignment section
                  <select
                    value={section}
                    onChange={(e) => change("$mvr2", "section", e.target.value)}
                  >
                    {[1, 2, 3].map((n) => (
                      <option key={n} value={n}>
                        Section {n}
                      </option>
                    ))}
                  </select>
                </label>
                {[
                  ["x", "Horizontal offset (points)"],
                  ["y", "Vertical offset (points)"],
                  ["scale", "Scale (%)"],
                ].map(([key, label]) => (
                  <label key={key}>
                    {label}
                    <input
                      type="number"
                      step={key === "scale" ? "0.1" : "0.5"}
                      min={key === "scale" ? 95 : -36}
                      max={key === "scale" ? 105 : 36}
                      value={String(
                        paperwork.$mvr2?.[key] ?? (key === "scale" ? 100 : 0),
                      )}
                      onChange={(e) => change("$mvr2", key, e.target.value)}
                    />
                  </label>
                ))}
                <p>
                  Positive offsets move text right/down. 72 points = 1 inch.
                  Print at <strong>Actual size / 100%</strong>, without “Fit to
                  page”.
                </p>
                <p>
                  The scan is a guide only. Text-only output contains no
                  background. Use a plain-paper test to align with your form
                  before loading the original.
                </p>
                <p>
                  Only the selected reassignment section and vehicle header will
                  print. Odometer and damage disclosures require your review.
                </p>
              </>
            )}
            {demo && (
              <p className="fine-print">
                Demo corrections stay in this browser session.
              </p>
            )}
          </aside>
          <main className="paperwork-canvas">
            <div className="paperwork-page-heading">
              <FileText size={17} />
              <strong>{form.title}</strong>
              {mode === "pack" && (
                <span>
                  {Math.min(index + 1, forms.length)} / {forms.length}
                </span>
              )}
            </div>
            {!context["deal.price"] && (
              <p className="paperwork-hint">
                No matching saved Desking proposal. Deal amounts remain blank;
                save a proposal or enter the amounts on the forms.
              </p>
            )}
            {form.id === "trade-MVR-63" && (
              <p className="paperwork-hint">
                MVR-63 cannot be used when a lienholder holds the title. Those
                trades require the secure MVR-63A form. Verify the trade’s legal
                owner and attorney before signing.
              </p>
            )}
            {titleCaseId && (
              <p className="paperwork-hint">
                {titleFormCatalog.find((f) => f.id === form.id)?.help}
              </p>
            )}
            <PdfPage
              key={form.id + ":" + pageIndex}
              form={form}
              values={values}
              context={context}
              onField={fieldChange}
              section={section}
              pageIndex={pageIndex}
            />
            {form.pages.length > 1 && (
              <nav className="paperwork-paging" aria-label="PDF pages">
                <button
                  className="btn small"
                  disabled={pageIndex === 0}
                  onClick={() => setPageIndex((p) => p - 1)}
                >
                  <ChevronLeft size={14} /> Previous page
                </button>
                <span>
                  Page {pageIndex + 1} of {form.pages.length} · All pages print
                </span>
                <button
                  className="btn small"
                  disabled={pageIndex === form.pages.length - 1}
                  onClick={() => setPageIndex((p) => p + 1)}
                >
                  Next page <ChevronRight size={14} />
                </button>
              </nav>
            )}
            <p className="paperwork-hint">
              Review every completed field before signing. Preview edits stay
              with this opportunity and do not change the original customer or
              Desking record.
            </p>
            {mode === "pack" && (
              <div className="paperwork-paging">
                <button
                  className="btn small"
                  disabled={index === 0}
                  onClick={() => {
                    setIndex((i) => i - 1);
                    setPageIndex(0);
                  }}
                >
                  <ChevronLeft size={14} />
                  Previous form
                </button>
                <button
                  className="btn small"
                  disabled={index === forms.length - 1}
                  onClick={() => {
                    setIndex((i) => i + 1);
                    setPageIndex(0);
                  }}
                >
                  Next form
                  <ChevronRight size={14} />
                </button>
              </div>
            )}
          </main>
        </div>
      </div>
    </dialog>
  );
}
