"use client";
import { useRef, useState } from "react";
import { ArrowLeft, RotateCcw } from "lucide-react";
import type {
  Command,
  PrintableQuote,
  QuickQuoteInput,
  Workspace,
} from "../lib/model";
import { canDesk } from "../lib/permissions";
import { printableQuickQuote } from "../lib/quick-quote";
import { Desking } from "./Desking";
import { CustomerForm } from "./CustomerForm";
import { Modal } from "./ui";

export function QuickQuote({
  ws,
  busy,
  error,
  onClose,
  onPrint,
  onCreate,
  onComplete,
  demo,
  onClearError,
}: {
  ws: Workspace;
  busy: boolean;
  error: string;
  demo: boolean;
  onComplete: (id: string, opportunityId?: string) => void;
  onClose: () => void;
  onClearError: () => void;
  onPrint: (quote: PrintableQuote) => void;
  onCreate: (
    command: Extract<
      Command,
      { type: "convert_quick_quote" | "convert_quick_quote_existing" }
    >,
  ) => Promise<{ ok: boolean; id?: string; opportunityId?: string }>;
}) {
  const convertedOpportunity = useRef<string | undefined>(undefined);
  const clearDraft = useRef<(() => Promise<boolean>) | null>(null);
  const [conversion, setConversion] = useState<{
    id: string;
    quote: QuickQuoteInput;
  } | null>(null);
  const [initialConversionId, setInitialConversionId] = useState(() =>
    crypto.randomUUID(),
  );
  const [revision, setRevision] = useState(0);
  async function convert(command: Parameters<typeof onCreate>[0]) {
    const result = await onCreate(command);
    if (result.ok) convertedOpportunity.current = result.opportunityId;
    return result;
  }
  return (
    <section className="panel quick-quote-panel">
      <div className="quick-quote-toolbar">
        <button className="text-btn" onClick={onClose} disabled={busy}>
          <ArrowLeft size={16} />
          Back to saved proposals
        </button>
        <button
          className="btn small"
          disabled={busy}
          onClick={async () => {
            if (
              !window.confirm("Discard this working estimate and start over?")
            )
              return;
            if (!(await clearDraft.current?.())) return;
            setRevision(revision + 1);
            setInitialConversionId(crypto.randomUUID());
            onClearError();
          }}
        >
          <RotateCcw size={14} />
          Start over
        </button>
      </div>
      <Desking
        key={revision}
        draftScope={ws.org.id + "/" + ws.member.id}
        persistDraft={!demo}
        onDraftReady={clearDraft}
        inventory={ws.inventory}
        pricing={ws.product_pricing?.[0]}
        canViewProfit={canDesk(ws.member.role)}
        busy={busy}
        quick={{
          conversionId: initialConversionId,
          onPrint: (q) => onPrint(printableQuickQuote(q, ws.inventory)),
          onCreate: (quote, id) => {
            onClearError();
            setConversion({ quote, id });
          },
        }}
      />
      {conversion && (
        <Modal
          title="Create customer & save quote"
          subtitle="Keep these figures on a new customer profile. Contact details are optional."
          wide
          onClose={() => {
            if (!busy) {
              setConversion(null);
              onClearError();
            }
          }}
        >
          <CustomerForm
            demo={demo}
            onComplete={(id) => {
              void clearDraft.current?.();
              onComplete(id, convertedOpportunity.current);
            }}
            existing={null}
            purpose="quick_quote"
            onUseExisting={(customerId, source) =>
              convert({
                type: "convert_quick_quote_existing",
                id: conversion.id,
                customer_id: customerId,
                source,
                quote: conversion.quote,
              })
            }
            ws={ws}
            busy={busy}
            error={error}
            submit={async (customer) => {
              return await convert({
                type: "convert_quick_quote",
                id: conversion.id,
                customer,
                quote: conversion.quote,
              });
            }}
          />
        </Modal>
      )}
    </section>
  );
}
