// Display formatting. Amounts are USD.

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const usd0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const num = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 });
const pct1 = new Intl.NumberFormat("en-US", { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });

export const money = (n: number) => usd.format(n);
/** Whole dollars, for headline numbers. */
export const money0 = (n: number) => usd0.format(n);
export const qty = (n: number) => num.format(n);
export const pct = (part: number, whole: number) => (whole ? pct1.format(part / whole) : "–");

export function date(iso: string | undefined): string {
  if (!iso) return "";
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function ago(iso: string | undefined): string {
  if (!iso) return "never";
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 36) return `${h} hr ago`;
  return date(iso);
}

/** Parse what people type in money fields: "$1,234.50" → 1234.5. Empty → undefined. */
export function parseMoney(s: string | number | null | undefined): number | undefined {
  if (typeof s === "number") return Number.isFinite(s) ? s : undefined;
  if (!s) return undefined;
  const t = s.replace(/[$,\s]/g, "");
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}
