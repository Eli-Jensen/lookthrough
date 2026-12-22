// Narrowing the portfolio to some accounts, institutions, classes or tax treatments, or to what
// matches a search. It returns accounts, so every total and chart can be computed from the
// result the same way as from the whole.

import { classify, effectiveSecurity, type Rules } from "./classify";
import { type Account, type AssetClass, displayTicker, isLiability, type Position, type TaxBucket } from "./types";

export interface PortfolioFilter {
  text: string;
  accounts: string[];
  /** Institution names; "" is accounts without one. */
  institutions: string[];
  classes: AssetClass[];
  taxes: TaxBucket[];
}

export const noFilter = (): PortfolioFilter => ({ text: "", accounts: [], institutions: [], classes: [], taxes: [] });

export const isFiltering = (f: PortfolioFilter) =>
  !!f.text.trim() || f.accounts.length + f.institutions.length + f.classes.length + f.taxes.length > 0;

const allows = <T>(list: readonly T[], x: T) => !list.length || list.includes(x);

/**
 * Choices within a list widen the result; the lists together narrow it. A fund that mixes
 * classes is kept whole when any part of it is in a chosen class. Only assets are filtered:
 * what you owe isn't part of any breakdown, so it's dropped.
 */
export function filterAccounts<A extends Account>(accounts: readonly A[], rules: Rules, f: PortfolioFilter): A[] {
  if (!isFiltering(f)) return [...accounts];
  const q = f.text.trim().toLowerCase();
  const keep = (a: Account, p: Position) => {
    if (!allows(f.taxes, p.taxBucket ?? a.taxBucket)) return false;
    if (f.classes.length) {
      const { mix } = classify(p, rules);
      if (!f.classes.some((c) => (mix[c] ?? 0) > 0)) return false;
    }
    if (!q) return true;
    const sec = effectiveSecurity(p.security, rules);
    return [sec.ticker, displayTicker(sec.ticker), sec.name].some((x) => x?.toLowerCase().includes(q));
  };
  return accounts.flatMap((a) => {
    if (isLiability(a) || !allows(f.accounts, a.id) || !allows(f.institutions, a.institution)) return [];
    const positions = a.positions.filter((p) => keep(a, p));
    return positions.length ? [{ ...a, positions }] : [];
  });
}
