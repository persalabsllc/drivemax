"use client";

import { ArrowLeft, CarFront, UserRound } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

export function DealDeskShell({
  buyer, vehicle, stock, onBack, children,
}: {
  buyer: string;
  vehicle: string;
  stock?: string;
  onBack: () => void;
  children: (actions: HTMLElement | null) => ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [ready, setReady] = useState(false);
  const [actions, setActions] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    setReady(true);
    return () => el?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      className="deal-desk-shell"
      aria-labelledby="deal-desk-title"
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.stopPropagation();
        event.preventDefault();
        onBack();
      }}
    >
      <header className="deal-desk-mast">
        <div className="deal-desk-width">
          <img src="/drive-max-logo.webp" alt="Drive Max Used Cars" width="100" height="43" />
          <span>Sales workspace</span>
        </div>
      </header>
      <div className="deal-desk-width deal-desk-page">
        <div className="deal-desk-topline">
          <button type="button" className="deal-desk-back" onClick={onBack} autoFocus>
            <ArrowLeft size={17} aria-hidden="true" /> Back to customer
          </button>
          <div ref={setActions} className="deal-desk-actions" />
        </div>
        <div className="deal-desk-intro">
          <h1 id="deal-desk-title">Deal desk</h1>
          <div className="deal-desk-identity">
            <span><UserRound size={16} aria-hidden="true" />{buyer}</span>
            <span><CarFront size={17} aria-hidden="true" />{vehicle}</span>
            {stock && <span className="deal-desk-stock">Stock {stock}</span>}
          </div>
        </div>
        {ready && children(actions)}
      </div>
    </dialog>
  );
}
