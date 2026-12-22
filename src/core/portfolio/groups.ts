// Accounts split into what you own and what you owe, sorted, each with its share of net worth,
// plus the largest holdings inside one account.

import { type Column, type SortKey, sortRows } from "../table/sort";
import { effectiveSecurity, type Rules } from "./classify";
import { TEMPLATES } from "./manual";
import { type AccountRow, isBalanceOnly, type Summary, securityKey } from "./summary";
import { type Account, isLiability, normalizeTicker, TAX_LABELS } from "./types";

/** How you like things shown. Kept in the vault so it follows you to every device. */
export interface SettingsDoc {
  v: 1;
  /** Before sorting by several columns: "value" or "name". Read, no longer written. */
  accountSort?: "value" | "name";
  accountSorts?: SortKey[];
}

export interface GroupRow<A extends Account = Account> {
  account: A;
  /** Dollars held, or owed for a liability (positive). */
  amount: number;
  /** Signed share of net worth (owed is negative); undefined when left out or net worth isn't positive. */
  share?: number;
  /** What kind of account, in words. */
  kind: string;
  /** When its numbers are from (ISO date or time). */
  updated?: string;
  /** Out of date: listed first, oldest first, whatever the sort. */
  old?: boolean;
}

export const ACCOUNT_COLUMNS: Column<GroupRow>[] = [
  { id: "value", label: "Amount", kind: "number", get: (r) => r.amount },
  { id: "name", label: "Name", kind: "text", get: (r) => r.account.name },
  { id: "institution", label: "Institution", kind: "text", get: (r) => r.account.institution },
  { id: "kind", label: "Type", kind: "text", get: (r) => r.kind },
  { id: "updated", label: "Last updated", kind: "date", get: (r) => r.updated },
];
export const DEFAULT_ACCOUNT_SORTS: SortKey[] = [{ id: "value", dir: "desc" }];

export function accountSorts(s: SettingsDoc): SortKey[] {
  const known = (s.accountSorts ?? []).filter((k) => ACCOUNT_COLUMNS.some((c) => c.id === k.id));
  if (known.length) return known;
  return s.accountSort === "name" ? [{ id: "name", dir: "asc" }] : DEFAULT_ACCOUNT_SORTS;
}

export const accountKind = (a: Account) =>
  a.manual ? TEMPLATES[a.manual.template].label : isLiability(a) ? (a.type === "loan" ? "Loan" : "Credit card") : TAX_LABELS[a.taxBucket];

export interface AccountGroup<A extends Account = Account> {
  id: "assets" | "liabilities";
  /** Accounts counted in totals; matches the Summary. */
  total: number;
  share?: number;
  rows: GroupRow<A>[];
}

const byName = (x: GroupRow, y: GroupRow) =>
  x.account.name.localeCompare(y.account.name, "en", { sensitivity: "base", numeric: true }) || x.account.id.localeCompare(y.account.id);

/** Out-of-date accounts first, oldest first; the rest keep their order. A sort by "Last updated"
 *  already says which end is old, so it's left alone. */
function oldFirst<R extends GroupRow>(rows: R[], sorts: readonly SortKey[]): R[] {
  if (sorts[0]?.id === "updated") return rows;
  const old = rows.filter((r) => r.old).sort((x, y) => Date.parse(x.updated ?? "") - Date.parse(y.updated ?? "") || 0);
  return [...old, ...rows.filter((r) => !r.old)];
}

/** Assets and liabilities as shares of net worth: the two add up to 100%. */
export function groupAccounts(
  s: Pick<Summary, "accounts" | "assets" | "liabilities" | "netWorth">,
  sorts: readonly SortKey[],
  updated: (a: Account) => string | undefined = (a) => a.asOf,
  isOld: (a: Account) => boolean = () => false,
): AccountGroup[] {
  const share = (signed: number) => (s.netWorth > 0 ? signed / s.netWorth : undefined);
  const group = (id: AccountGroup["id"], total: number, of: (r: AccountRow) => number): AccountGroup => {
    const sign = id === "assets" ? 1 : -1;
    const rows = s.accounts
      .filter((r) => isLiability(r.account) === (id === "liabilities"))
      .map((r) => ({
        account: r.account,
        amount: of(r),
        share: r.account.excluded ? undefined : share(sign * of(r)),
        kind: accountKind(r.account),
        updated: updated(r.account),
        ...(!r.account.excluded && isOld(r.account) ? { old: true } : {}),
      }));
    return { id, total, share: share(sign * total), rows: oldFirst(sortRows(rows.sort(byName), sorts, ACCOUNT_COLUMNS), sorts) };
  };
  return [group("assets", s.assets, (r) => r.value), group("liabilities", s.liabilities, (r) => r.owed)];
}

export interface TopHolding {
  key: string;
  ticker?: string;
  name?: string;
  value: number;
  /** Share of the account, 0–1. */
  share: number;
}
export interface TopHoldings {
  top: TopHolding[];
  /** Holdings beyond the ones listed. */
  more: number;
  moreValue: number;
  moreShare: number;
}

/** An investment account whose holdings we know (not just a total balance). */
export const hasHoldings = (a: Account) => a.type === "investment" && !isBalanceOnly(a) && a.positions.some((p) => p.value > 0);

/** The account's largest holdings; the same security held twice (e.g. Roth and pre-tax TSP) counts once. */
export function topHoldings(a: Account, rules: Rules, n = 5): TopHoldings {
  const merged = new Map<string, Omit<TopHolding, "share">>();
  for (const p of a.positions) {
    const sec = effectiveSecurity(p.security, rules);
    const key = securityKey(p, rules);
    const h = merged.get(key);
    if (h) h.value += p.value;
    else merged.set(key, { key, ticker: normalizeTicker(sec.ticker), name: sec.name, value: p.value });
  }
  const total = a.positions.reduce((s, p) => s + p.value, 0);
  const share = (v: number) => (total > 0 ? v / total : 0);
  const all = [...merged.values()]
    .filter((h) => Math.abs(h.value) > 0.005)
    .sort((x, y) => y.value - x.value)
    .map((h) => ({ ...h, share: share(h.value) }));
  const rest = all.slice(n);
  const moreValue = rest.reduce((s, h) => s + h.value, 0);
  return { top: all.slice(0, n), more: rest.length, moreValue, moreShare: share(moreValue) };
}
