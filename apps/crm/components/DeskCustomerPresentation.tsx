"use client";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Printer, X } from "lucide-react";
import {
  CustomerQuoteSheet,
  type CustomerQuoteProps,
} from "./CustomerQuoteSheet";

export function DeskCustomerPresentation({
  onClose,
  printOnOpen = false,
  ...quoteProps
}: CustomerQuoteProps & {
  onClose: () => void;
  printOnOpen?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    document.body.classList.add("cq-presenting");
    let cancelled = false;
    if (printOnOpen) {
      const logo = dialog.querySelector("img");
      Promise.allSettled([document.fonts.ready, logo?.decode()]).then(() => {
        if (!cancelled)
          window.requestAnimationFrame(() => {
            if (!cancelled) window.print();
          });
      });
    }
    return () => {
      cancelled = true;
      document.body.classList.remove("cq-presenting");
      dialog.close();
    };
  }, [printOnOpen]);
  if (typeof document === "undefined") return null;
  return createPortal(
    <dialog
      className="cq-presentation"
      ref={ref}
      aria-label="Customer presentation"
      onCancel={onClose}
    >
      <div className="cq-toolbar">
        <button type="button" onClick={() => window.print()}>
          <Printer size={16} />
          Print quote
        </button>
        <button type="button" onClick={onClose} aria-label="Close presentation">
          <X size={18} />
        </button>
      </div>
      <CustomerQuoteSheet {...quoteProps} />
    </dialog>,
    document.body,
  );
}
