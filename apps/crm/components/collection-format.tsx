import type { CollectionBalance } from "../lib/collections";

const dateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

export function collectionDate(value: string | null | undefined) {
  if (!value) return "—";
  return dateFormat.format(new Date(value + "T12:00:00Z"));
}

const statuses: Record<CollectionBalance["status"], string> = {
  current: "Current",
  due: "Due today",
  grace: "Past due · in grace",
  past_due: "Past due",
  paid: "Paid off",
  not_started: "Not started",
  unwound: "Unwound",
};

export function AccountStatus({ balance }: { balance: CollectionBalance }) {
  return (
    <span className={`col-status col-status-${balance.status}`}>
      {statuses[balance.status]}
    </span>
  );
}
