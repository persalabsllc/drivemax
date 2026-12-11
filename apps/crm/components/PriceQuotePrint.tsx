import {
  CustomerQuoteSheet,
  type CustomerQuoteProps,
} from "./CustomerQuoteSheet";

export function PriceQuotePrint(props: CustomerQuoteProps) {
  return (
    <div className="print-sheet cq-print-sheet">
      <CustomerQuoteSheet {...props} />
    </div>
  );
}
