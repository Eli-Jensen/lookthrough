// Turns Plaid API responses into Accounts, and runs a sync over every linked Item.
// The network call is injected (the browser goes through our stateless relay), so this file is pure.

import { logPull } from "./refresh";
import type { Account, AccountType, Position, PriceBook, TaxBucket } from "./types";
import { normalizeTicker } from "./types";

export type PlaidEnv = "sandbox" | "production";

/** One Plaid connection (an "Item"): one login at one institution. Lives only in the encrypted vault. */
export interface PlaidItem {
  itemId: string;
  accessToken: string;
  env: PlaidEnv;
  institution: string;
  institutionId?: string;
  createdAt: string;
  /** Products Plaid says this Item has (from the last sync). */
  products?: string[];
  lastSync?: string;
  /** When Plaid last got data from the institution, by its own account (newer than this = nothing new). */
  dataAsOf?: string;
  /** Times new numbers were asked for in the last day (see refresh.ts). */
  pulls?: string[];
  /** Why the last such request failed, if it did. */
  pullError?: { code: string; at: string };
  /** Holdings were requested to refresh after linking (done once). */
  refreshed?: boolean;
  error?: { code: string; message: string };
}

export interface PlaidSettings {
  env: PlaidEnv;
  clientId: string;
  /** Secret for `env`. */
  secret: string;
  items: PlaidItem[];
  /** Items ever created with these keys in production (Trial caps at 10; removing doesn't give one back). */
  itemsCreated: number;
  /** Random id sent to Plaid as client_user_id (never the account's uid or email). */
  userId: string;
}

export const TRIAL_ITEM_CAP = 10;

// ---- Plaid response shapes (only the fields we read) ---------------------------------------
interface PAccount {
  account_id: string;
  name: string;
  official_name?: string | null;
  mask?: string | null;
  type: string;
  subtype?: string | null;
  balances: { current?: number | null; available?: number | null; limit?: number | null; iso_currency_code?: string | null };
}
interface PItem {
  item_id: string;
  institution_id?: string | null;
  institution_name?: string | null;
  products?: string[];
  consented_products?: string[];
  billed_products?: string[];
}
interface PSecurity {
  security_id: string;
  ticker_symbol?: string | null;
  name?: string | null;
  type?: string | null;
  subtype?: string | null;
  is_cash_equivalent?: boolean | null;
  /** FactSet economic sector, e.g. "Technology Services"; "Miscellaneous" for funds. */
  sector?: string | null;
  /** FactSet industry, e.g. "Medical Specialties". */
  industry?: string | null;
}
interface PHolding {
  account_id: string;
  security_id: string;
  quantity: number;
  institution_price?: number | null;
  institution_price_as_of?: string | null;
  institution_value: number;
  cost_basis?: number | null;
}
export interface AccountsResponse {
  accounts: PAccount[];
  item: PItem;
}
export interface HoldingsResponse extends AccountsResponse {
  holdings: PHolding[];
  securities: PSecurity[];
}
interface ItemResponse {
  status?: Partial<Record<"investments" | "transactions", { last_successful_update?: string | null } | null>> | null;
}
export interface LiabilitiesResponse extends AccountsResponse {
  liabilities: {
    credit?: { account_id: string; aprs?: { apr_percentage: number; apr_type: string }[] }[] | null;
    student?: { account_id: string; interest_rate_percentage?: number | null }[] | null;
    mortgage?: { account_id: string; interest_rate?: { percentage?: number | null } | null }[] | null;
  };
}

const ACCOUNT_TYPES: Record<string, AccountType> = {
  investment: "investment",
  brokerage: "investment",
  depository: "cash",
  credit: "credit",
  loan: "loan",
};

const TRADITIONAL = new Set([
  "401a",
  "401k",
  "403b",
  "457b",
  "ira",
  "keogh",
  "pension",
  "profit sharing plan",
  "retirement",
  "rollover",
  "sarsep",
  "sep ira",
  "simple ira",
  "thrift savings plan",
  "lif",
  "lira",
  "rrif",
  "rrsp",
]);
const ROTH = new Set(["roth", "roth 401k", "roth 403b"]);
const NONE = new Set(["529", "education savings account", "ugma", "utma", "trust"]);

export function taxBucketFor(type: string, subtype?: string | null): TaxBucket {
  const s = (subtype ?? "").toLowerCase();
  if (type === "depository") return "cash";
  if (type === "credit" || type === "loan") return "none";
  if (s === "hsa" || s === "health reimbursement arrangement") return "hsa";
  if (ROTH.has(s)) return "roth";
  if (TRADITIONAL.has(s)) return "traditional";
  if (NONE.has(s)) return "none";
  return "brokerage";
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function displayName(a: PAccount) {
  const base = a.official_name?.trim() || a.name;
  return a.mask ? `${base} …${a.mask}` : base;
}

export interface MapInput {
  item: PlaidItem;
  accounts: PAccount[];
  holdings?: HoldingsResponse;
  liabilities?: LiabilitiesResponse;
  on: string;
}

/** Plaid → Accounts for one Item. Account ids are stable: "plaid-<account_id>". */
export function mapItem({ item, accounts, holdings, liabilities, on }: MapInput): Account[] {
  const secs = new Map((holdings?.securities ?? []).map((s) => [s.security_id, s]));
  const rates = new Map<string, number>();
  for (const c of liabilities?.liabilities.credit ?? []) {
    const purchase = c.aprs?.find((x) => x.apr_type === "purchase_apr") ?? c.aprs?.[0];
    if (purchase) rates.set(c.account_id, purchase.apr_percentage);
  }
  for (const s of liabilities?.liabilities.student ?? [])
    if (s.interest_rate_percentage != null) rates.set(s.account_id, s.interest_rate_percentage);
  for (const m of liabilities?.liabilities.mortgage ?? [])
    if (m.interest_rate?.percentage != null) rates.set(m.account_id, m.interest_rate.percentage);

  return accounts.map((pa) => {
    const type = ACCOUNT_TYPES[pa.type] ?? "other";
    const base: Account = {
      id: `plaid-${pa.account_id}`,
      name: displayName(pa),
      institution: item.institution,
      source: "plaid",
      type,
      taxBucket: taxBucketFor(pa.type, pa.subtype),
      positions: [],
      asOf: on,
      plaid: {
        itemId: item.itemId,
        accountId: pa.account_id,
        mask: pa.mask ?? undefined,
        type: pa.type,
        subtype: pa.subtype ?? undefined,
        holdingsShared: item.products?.includes("investments") ?? !!holdings,
        ...(pa.balances.current == null ? { balanceMissing: true } : {}),
      },
    };
    const current = pa.balances.current ?? 0;

    if (type === "credit" || type === "loan") return { ...base, owed: round2(current), rate: rates.get(pa.account_id) };

    if (type === "investment" && holdings) {
      const positions: Position[] = holdings.holdings
        .filter((h) => h.account_id === pa.account_id)
        .map((h) => {
          const s = secs.get(h.security_id);
          return {
            id: `p-${h.security_id}`,
            security: {
              ticker: normalizeTicker(s?.ticker_symbol?.startsWith("CUR:") ? undefined : s?.ticker_symbol),
              name: s?.ticker_symbol?.startsWith("CUR:") ? "Cash" : (s?.name ?? undefined),
              plaidSecurityId: h.security_id,
              plaidType: s?.type ?? undefined,
              plaidSubtype: s?.subtype ?? undefined,
              plaidCashEquivalent: s?.is_cash_equivalent ?? undefined,
              plaidSector: s?.sector ?? undefined,
              plaidIndustry: s?.industry ?? undefined,
            },
            quantity: h.quantity,
            price: h.institution_price ?? undefined,
            priceAsOf: h.institution_price_as_of ?? undefined,
            value: round2(h.institution_value),
            costBasis: h.cost_basis ?? undefined,
          };
        });
      if (positions.length) {
        // Uninvested cash some institutions report only in the balance, not as a holding.
        const gap = round2(current - positions.reduce((s, p) => s + p.value, 0));
        if (gap > 1 && gap > Math.abs(current) * 0.001)
          positions.push({ id: "uninvested", security: { name: "Cash (not itemized)" }, value: gap, fixedMix: { cash: 1 } });
        return { ...base, positions };
      }
    }

    // Bank accounts, and investment accounts whose holdings aren't shared or haven't arrived:
    // one balance line. A non-cash balance gets its own id so it can be classified (and isn't
    // merged with other accounts' balances).
    if (type === "cash")
      return { ...base, positions: [{ id: "balance", security: { name: "Cash" }, value: round2(current), fixedMix: { cash: 1 } }] };
    return {
      ...base,
      positions: [
        {
          id: "balance",
          security: { name: `${displayName(pa)} balance`, plaidSecurityId: `balance-${pa.account_id}` },
          value: round2(current),
        },
      ],
    };
  });
}

// ---- Sync -----------------------------------------------------------------------------------

export class PlaidApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Calls one allowlisted relay op with the user's keys; throws PlaidApiError on Plaid errors. */
export type PlaidCall = <T>(op: string, body: Record<string, unknown>) => Promise<T>;

export interface SyncResult {
  accounts: Account[];
  items: PlaidItem[];
  errors: { institution: string; code: string; message: string }[];
}

const FRIENDLY: Record<string, string> = {
  ITEM_LOGIN_REQUIRED: "The bank needs you to sign in again. Use Reconnect (it doesn't use up a connection).",
  PRODUCT_NOT_READY: "The institution is still sending holdings. Try Sync again in a few minutes.",
  INSTITUTION_DOWN: "The institution isn't responding right now. Try again later.",
  INSTITUTION_NOT_RESPONDING: "The institution isn't responding right now. Try again later.",
  RATE_LIMIT_EXCEEDED: "Plaid asked us to slow down. Try again in a minute.",
  INVALID_API_KEYS: "Plaid didn't accept your Client ID or secret. Check them in Plaid settings.",
  ITEM_NOT_FOUND: "Plaid no longer has this connection. Remove it and link again.",
};
export const friendly = (code: string, fallback: string) => FRIENDLY[code] ?? fallback;

/**
 * Sync every Item: accounts + holdings (if the Item has Investments) + liabilities (if it has
 * Liabilities). One Item failing never stops the others; its last good accounts are kept.
 * Items in `pull` first have Plaid get new numbers from the institution (the caller logs it).
 */
export async function syncAll(
  call: PlaidCall,
  items: PlaidItem[],
  previous: Account[],
  on: string,
  pull: ReadonlySet<string> = new Set(),
): Promise<SyncResult> {
  const out: Account[] = [];
  const errors: SyncResult["errors"] = [];
  const nextItems: PlaidItem[] = [];
  for (const stored of items) {
    let it = stored;
    const body = { access_token: it.accessToken };
    const askForNew = async () => {
      try {
        await call("investments_refresh", body);
        it = { ...it, pullError: undefined };
      } catch (e) {
        it = { ...it, pullError: { code: e instanceof PlaidApiError ? e.code : "NETWORK", at: new Date().toISOString() } };
      }
    };
    try {
      if (pull.has(it.itemId)) await askForNew();
      const acc = await call<AccountsResponse>("accounts_get", body);
      const products = [...new Set([...(acc.item.products ?? []), ...(acc.item.consented_products ?? [])])];
      let holdings: HoldingsResponse | undefined;
      let liabilities: LiabilitiesResponse | undefined;
      const notes: string[] = [];
      if (products.includes("investments")) {
        try {
          holdings = await call<HoldingsResponse>("investments_holdings_get", body);
        } catch (e) {
          if (!(e instanceof PlaidApiError) || e.code !== "PRODUCT_NOT_READY") throw e;
          notes.push(e.code);
        }
        // Some institutions send nothing until asked once (seen with Fidelity in testing).
        if (!it.refreshed && (!holdings || holdings.holdings.length === 0)) {
          it = { ...it, refreshed: true };
          if (!pull.has(it.itemId)) {
            it = logPull(it, Date.now());
            await askForNew();
          }
        }
      }
      if (products.includes("liabilities")) {
        try {
          liabilities = await call<LiabilitiesResponse>("liabilities_get", body);
        } catch (e) {
          if (!(e instanceof PlaidApiError)) throw e; // a missing liabilities product shouldn't hide balances
        }
      }
      // When Plaid itself last reached the institution. Nice to know, never worth failing over.
      const status = (await call<ItemResponse>("item_get", body).catch(() => null))?.status;
      const dataAsOf = [status?.investments, status?.transactions]
        .flatMap((x) => x?.last_successful_update ?? [])
        .sort()
        .at(-1);
      out.push(...mapItem({ item: { ...it, products }, accounts: acc.accounts, holdings, liabilities, on }));
      nextItems.push({
        ...it,
        institution: it.institution || acc.item.institution_name || "Unknown",
        institutionId: acc.item.institution_id ?? it.institutionId,
        products,
        lastSync: new Date().toISOString(),
        dataAsOf: dataAsOf ?? it.dataAsOf,
        error: notes.length ? { code: notes[0], message: friendly(notes[0], notes[0]) } : undefined,
      });
    } catch (e) {
      const code = e instanceof PlaidApiError ? e.code : "NETWORK";
      const message = e instanceof PlaidApiError ? friendly(e.code, e.message) : "Couldn't reach the sync service. Try again.";
      errors.push({ institution: it.institution, code, message });
      nextItems.push({ ...it, error: { code, message } });
      out.push(...previous.filter((a) => a.plaid?.itemId === it.itemId)); // keep the last good data
    }
  }
  return { accounts: out, items: nextItems, errors };
}

// ---- live prices for linked holdings -----------------------------------------------------
// Brokerages report holdings at their last close (often yesterday's), so on a big market day a
// linked account lags. When a public quote is newer, value the shares at it instead.

const CUSIP_TICKER = /^[0-9]{3}[0-9A-Z]{5}[0-9]$/;
const NOT_REPRICED = new Set(["cash", "fixed income", "derivative", "cryptocurrency"]);

/** Tickers of linked holdings that can take a live quote. */
export function liveTickers(a: Account): string[] {
  if (a.source !== "plaid") return [];
  return a.positions.filter(repriceable).map((p) => normalizeTicker(p.security.ticker)!);
}

function repriceable(p: Position): boolean {
  const t = normalizeTicker(p.security.ticker);
  return (
    !!t &&
    !CUSIP_TICKER.test(t) &&
    !t.startsWith("CUR:") &&
    !p.security.plaidCashEquivalent &&
    !NOT_REPRICED.has(p.security.plaidType ?? "") &&
    !!p.quantity
  );
}

/**
 * A linked account with its holdings valued at quotes newer than the brokerage's price. A
 * quote more than 2x away from the brokerage's value is ignored (probably a different security
 * behind the same ticker), as are money markets.
 */
export function repriceLive(a: Account, book: PriceBook): Account {
  if (a.source !== "plaid") return a;
  let changed = false;
  const positions = a.positions.map((p) => {
    if (!repriceable(p)) return p;
    const live = book[normalizeTicker(p.security.ticker)!];
    if (!live || live.kind === "moneymarket" || (p.priceAsOf && live.asOf <= p.priceAsOf)) return p;
    const value = Math.round(p.quantity! * live.price * 100) / 100;
    if (p.value > 0 && (value / p.value > 2 || value / p.value < 0.5)) return p;
    changed = true;
    return { ...p, price: live.price, priceAsOf: live.asOf, value };
  });
  return changed ? { ...a, positions } : a;
}
