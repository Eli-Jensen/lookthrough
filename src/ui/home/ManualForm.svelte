<script lang="ts">
// Add a manual account, or record a new dated entry for one. Every save appends to the
// account's history (an entry on the same date replaces that day's entry).
import {
  type FmvSource,
  type Grant,
  type GrantType,
  latest,
  type ManualHolding,
  type ManualSpec,
  type RealKind,
  TEMPLATES,
  type TemplateId,
  TSP_FUND_IDS,
  type TspFund,
} from "../../core/portfolio/manual";
import { TAX_LABELS, type TaxBucket, today } from "../../core/portfolio/types";
import { parseMoney } from "../../lib/format";
import { portfolio, type ViewAccount } from "../../lib/portfolio.svelte";

let { template, account = null, ondone }: { template: TemplateId; account?: ViewAccount | null; ondone: (id: string) => void } = $props();

const info = $derived(TEMPLATES[template]);
const spec = $derived(account?.manual);
const prev = $derived(spec ? (latest(spec.history as { date: string }[]) as Record<string, unknown> | undefined) : undefined);

// ---- shared fields -----------------------------------------------------------------------
let name = $state("");
let institution = $state("");
let taxBucket = $state<TaxBucket>("brokerage");
let date = $state(today());
let error = $state("");
let busy = $state(false);

// ---- per template ------------------------------------------------------------------------
let balance = $state("");
let rate = $state("");
let liabilityKind = $state<"loan" | "credit">("loan");
let realKind = $state<RealKind>("home");
let value = $state("");
let coin = $state("");
let quantity = $state("");
type Row = {
  ticker: string;
  /** Enter shares, or a dollar value that then moves with the ticker's price. */
  by: "shares" | "dollars";
  quantity: string;
  value: string;
  name?: string;
  price?: number;
  /** The saved dollar value and the price it was entered at; kept while the value is unchanged. */
  saved?: { value: string; valuePrice: number };
};
const newRow = (): Row => ({ ticker: "", by: "shares", quantity: "", value: "" });
let rows = $state<Row[]>([newRow()]);
let cash = $state("");
let tsp = $state<Record<string, { shares: string; balance: string }>>({});
let tspByBalance = $state(true);
let roth = $state("0");
let company = $state("");
let fmv = $state("");
let fmvSource = $state<FmvSource>("409a");
type GrantRow = {
  id: string;
  type: GrantType;
  quantity: string;
  strike: string;
  vestStart: string;
  cliffMonths: string;
  vestMonths: string;
  label: string;
  /** Shares you own: total paid. */
  cost: string;
};
let grants = $state<GrantRow[]>([]);

const newGrant = (): GrantRow => ({
  id: crypto.randomUUID().slice(0, 8),
  type: "shares",
  quantity: "",
  strike: "",
  vestStart: today(),
  cliffMonths: "12",
  vestMonths: "48",
  label: "",
  cost: "",
});

// Prefill from the account (update) or defaults (new).
$effect.pre(() => {
  name = account?.name ?? "";
  institution = account?.institution ?? "";
  taxBucket = account?.taxBucket ?? TEMPLATES[template].taxBucket;
  date = today();
  const p = prev;
  const s = spec;
  for (const f of TSP_FUND_IDS) tsp[f] = { shares: "", balance: "" };
  if (!s || !p) {
    if (template === "private") grants = [newGrant()];
    return;
  }
  switch (s.template) {
    case "cash":
      balance = String(p.balance ?? "");
      break;
    case "liability":
      balance = String(p.balance ?? "");
      rate = p.rate === undefined ? "" : String(p.rate);
      liabilityKind = s.kind;
      break;
    case "real":
      value = String(p.value ?? "");
      realKind = s.kind;
      break;
    case "crypto":
      coin = String(p.coin ?? "");
      quantity = String(p.quantity ?? "");
      break;
    case "investment": {
      const hs = (p.holdings as ManualHolding[]) ?? [];
      rows = hs.length
        ? hs.map((h): Row => {
            const byValue = h.quantity === undefined && h.value !== undefined;
            return {
              ticker: h.ticker ?? "",
              by: byValue ? "dollars" : "shares",
              quantity: h.quantity === undefined ? "" : String(h.quantity),
              value: byValue ? String(h.value) : "",
              name: h.name,
              price: h.price,
              saved: byValue && h.valuePrice ? { value: String(h.value), valuePrice: h.valuePrice } : undefined,
            };
          })
        : [newRow()];
      cash = p.cash === undefined ? "" : String(p.cash);
      break;
    }
    case "tsp": {
      const funds = (p.funds ?? {}) as Record<string, { shares?: number; balance?: number }>;
      tspByBalance = Object.values(funds).some((x) => x.balance !== undefined && x.shares === undefined);
      for (const f of TSP_FUND_IDS) {
        const x = funds[f];
        tsp[f] = { shares: x?.shares === undefined ? "" : String(x.shares), balance: x?.balance === undefined ? "" : String(x.balance) };
      }
      roth = String(p.rothPercent ?? 0);
      break;
    }
    case "private":
      company = s.company;
      fmv = String(p.fmv ?? "");
      fmvSource = (p.source as FmvSource) ?? "409a";
      grants = s.grants.map((g) => ({
        id: g.id,
        type: g.type,
        quantity: String(g.quantity),
        strike: g.strike === undefined ? "" : String(g.strike),
        // Owned shares don't vest; vesting fields get defaults in case the type is changed.
        vestStart: g.type === "shares" ? today() : g.vestStart,
        cliffMonths: g.type === "shares" ? "12" : String(g.cliffMonths),
        vestMonths: g.type === "shares" ? "48" : String(g.vestMonths),
        label: g.label ?? "",
        cost: g.cost === undefined ? "" : String(g.cost),
      }));
      break;
  }
});

const num = (s: string, what: string, opts: { required?: boolean; min?: number } = {}) => {
  const n = parseMoney(s);
  if (n === undefined) {
    if (opts.required) throw new Error(`Enter ${what}.`);
    return undefined;
  }
  if (opts.min !== undefined && n < opts.min) throw new Error(`${what[0].toUpperCase()}${what.slice(1)} can't be below ${opts.min}.`);
  return n;
};

/** Append an entry, replacing one on the same date. */
function withEntry<T extends { date: string }>(history: T[] | undefined, e: T): T[] {
  return [...(history ?? []).filter((x) => x.date !== e.date), e].sort((a, b) => a.date.localeCompare(b.date));
}

function build(): ManualSpec {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Choose the date these numbers are from.");
  const old = spec as ManualSpec | undefined;
  function h<T>(): T[] {
    return (old?.history as unknown as T[] | undefined) ?? [];
  }
  switch (template) {
    case "cash":
      return { template, history: withEntry(h(), { date, balance: num(balance, "the balance", { required: true })! }) };
    case "liability":
      return {
        template,
        kind: liabilityKind,
        history: withEntry(h(), {
          date,
          balance: num(balance, "what you owe", { required: true, min: 0 })!,
          rate: num(rate, "the rate", { min: 0 }),
        }),
      };
    case "real":
      return { template, kind: realKind, history: withEntry(h(), { date, value: num(value, "its value", { required: true, min: 0 })! }) };
    case "crypto": {
      const c = coin.trim().toUpperCase();
      if (!/^[A-Z0-9]{2,10}$/.test(c)) throw new Error("Enter the coin's ticker, like XMR or BTC.");
      return { template, history: withEntry(h(), { date, coin: c, quantity: num(quantity, "the quantity", { required: true, min: 0 })! }) };
    }
    case "investment": {
      const holdings: ManualHolding[] = [];
      for (const r of rows) {
        const t = r.ticker.trim().toUpperCase();
        const dollars = r.by === "dollars";
        const q = dollars ? undefined : num(r.quantity, `the quantity of ${t || "a holding"}`, { min: 0 });
        const v = dollars ? num(r.value, `the dollar value of ${t || "a holding"}`, { min: 0 }) : undefined;
        if (!t && q === undefined && v === undefined) continue;
        if (!t && !r.name) throw new Error("Every holding needs a ticker.");
        if (q === undefined && v === undefined) throw new Error(dollars ? `Enter a dollar value for ${t}.` : `Enter a quantity for ${t}.`);
        // An unchanged dollar value keeps its entry price, so it keeps moving from where it was.
        const valuePrice = dollars && r.saved && r.saved.value === r.value.trim() ? r.saved.valuePrice : undefined;
        holdings.push({
          ticker: t || undefined,
          name: r.name,
          quantity: q,
          value: v,
          price: q !== undefined ? r.price : undefined,
          ...(valuePrice ? { valuePrice } : {}),
        });
      }
      const c = num(cash, "the cash", { min: 0 });
      if (!holdings.length && c === undefined) throw new Error("Add at least one holding or a cash amount.");
      return { template, history: withEntry(h(), { date, holdings, cash: c }) };
    }
    case "tsp": {
      const funds: Partial<Record<TspFund, { shares?: number; balance?: number }>> = {};
      for (const f of TSP_FUND_IDS) {
        const n = num(tspByBalance ? tsp[f].balance : tsp[f].shares, `the ${f} Fund ${tspByBalance ? "balance" : "shares"}`, { min: 0 });
        if (n) funds[f] = tspByBalance ? { balance: n } : { shares: n };
      }
      if (!Object.keys(funds).length) throw new Error(`Enter ${tspByBalance ? "a balance" : "shares"} for at least one fund.`);
      const r = num(roth, "the Roth share", { min: 0 }) ?? 0;
      if (r > 100) throw new Error("The Roth share can't be over 100%.");
      return { template, history: withEntry(h(), { date, funds, rothPercent: r }) };
    }
    case "private": {
      if (!company.trim()) throw new Error("Enter the company's name.");
      const gs: Grant[] = grants.map((g, i) => {
        const what = `grant ${i + 1}`;
        if (g.type === "shares") {
          // Already yours: fully vested, nothing to schedule.
          const cost = num(g.cost, `the total cost of ${what}`, { min: 0 });
          return {
            id: g.id,
            type: g.type,
            quantity: num(g.quantity, `the number of shares in ${what}`, { required: true, min: 0 })!,
            vestStart: date,
            cliffMonths: 0,
            vestMonths: 0,
            label: g.label.trim() || undefined,
            ...(cost !== undefined ? { cost } : {}),
          };
        }
        const out: Grant = {
          id: g.id,
          type: g.type,
          quantity: num(g.quantity, `the number of shares in ${what}`, { required: true, min: 0 })!,
          vestStart: g.vestStart,
          cliffMonths: num(g.cliffMonths, `the cliff for ${what}`, { min: 0 }) ?? 0,
          vestMonths: num(g.vestMonths, `the vesting period for ${what}`, { min: 0 }) ?? 0,
          label: g.label.trim() || undefined,
        };
        if (g.type === "iso" || g.type === "nso") out.strike = num(g.strike, `the strike price for ${what}`, { required: true, min: 0 });
        if (!/^\d{4}-\d{2}-\d{2}$/.test(g.vestStart)) throw new Error(`Choose a vesting start date for ${what}.`);
        return out;
      });
      if (!gs.length) throw new Error("Add at least one grant.");
      return {
        template,
        company: company.trim(),
        grants: gs,
        history: withEntry(h(), { date, fmv: num(fmv, "the FMV per share", { required: true, min: 0 })!, source: fmvSource }),
      };
    }
  }
}

async function save(ev: SubmitEvent) {
  ev.preventDefault();
  error = "";
  let s: ManualSpec;
  try {
    s = build();
  } catch (e) {
    error = (e as Error).message;
    return;
  }
  busy = true;
  try {
    const label = name.trim() || (template === "private" ? `${company.trim()} stock` : info.label);
    if (account) {
      await portfolio.updateManual(account.id, { spec: s, name: label, institution, taxBucket });
      ondone(account.id);
    } else {
      ondone(await portfolio.addManual({ name: label, institution, taxBucket, spec: s }));
    }
  } catch (e) {
    error = (e as Error).message;
  } finally {
    busy = false;
  }
}

const showsTax = $derived(template === "investment" || template === "private" || template === "crypto");
const CORE: TspFund[] = ["G", "F", "C", "S", "I"];
const COINS = ["XMR", "BTC", "ETH", "SOL", "LTC", "ADA", "DOGE", "XRP"];
</script>

<form class="flex flex-col gap-5" onsubmit={save} novalidate>
  {#if !account}<p class="hint -mt-2">{info.hint}</p>{/if}

  <div class="grid gap-4 sm:grid-cols-2">
    <div class="field">
      <label class="label" for="m-name">Name</label>
      <input id="m-name" class="input" bind:value={name} placeholder={template === "private" ? "e.g. Employer stock" : info.label} autocomplete="off" />
    </div>
    <div class="field">
      <label class="label" for="m-inst">Where it's held <span class="font-normal text-muted">(optional)</span></label>
      <input id="m-inst" class="input" bind:value={institution} autocomplete="off" />
    </div>
  </div>

  {#if template === "cash"}
    <div class="field">
      <label class="label" for="m-bal">Balance</label>
      <input id="m-bal" class="input" inputmode="decimal" bind:value={balance} placeholder="$0.00" />
    </div>
  {:else if template === "liability"}
    <fieldset class="flex gap-4">
      <legend class="label mb-2">What is it?</legend>
      <label class="flex items-center gap-2"><input type="radio" bind:group={liabilityKind} value="loan" /> Loan</label>
      <label class="flex items-center gap-2"><input type="radio" bind:group={liabilityKind} value="credit" /> Card</label>
    </fieldset>
    <div class="grid gap-4 sm:grid-cols-2">
      <div class="field">
        <label class="label" for="m-owed">Amount owed</label>
        <input id="m-owed" class="input" inputmode="decimal" bind:value={balance} placeholder="$0.00" />
      </div>
      <div class="field">
        <label class="label" for="m-rate">Interest rate <span class="font-normal text-muted">(optional, %)</span></label>
        <input id="m-rate" class="input" inputmode="decimal" bind:value={rate} />
      </div>
    </div>
  {:else if template === "real"}
    <fieldset class="flex flex-wrap gap-4">
      <legend class="label mb-2">What is it?</legend>
      <label class="flex items-center gap-2"><input type="radio" bind:group={realKind} value="home" /> Home or land</label>
      <label class="flex items-center gap-2"><input type="radio" bind:group={realKind} value="vehicle" /> Vehicle</label>
      <label class="flex items-center gap-2"><input type="radio" bind:group={realKind} value="other" /> Something else</label>
    </fieldset>
    <div class="field">
      <label class="label" for="m-val">What it's worth</label>
      <input id="m-val" class="input" inputmode="decimal" bind:value={value} placeholder="$0.00" />
      <p class="hint">Your own estimate. A home's loan goes in separately as a loan.</p>
    </div>
  {:else if template === "crypto"}
    <div class="grid gap-4 sm:grid-cols-2">
      <div class="field">
        <label class="label" for="m-coin">Coin</label>
        <input id="m-coin" class="input uppercase" list="coins" bind:value={coin} placeholder="XMR, BTC, ETH…" autocomplete="off" spellcheck="false" />
        <datalist id="coins">{#each COINS as c (c)}<option value={c}></option>{/each}</datalist>
      </div>
      <div class="field">
        <label class="label" for="m-qty">Quantity</label>
        <input id="m-qty" class="input" inputmode="decimal" bind:value={quantity} />
      </div>
    </div>
    <p class="hint">Only the amount. Never enter a seed phrase, private key or view key here or anywhere else.</p>
  {:else if template === "investment"}
    <fieldset class="flex flex-col gap-2">
      <legend class="label mb-1">Holdings</legend>
      <div class="grid grid-cols-[1fr_1fr_auto_auto] gap-2 text-sm text-muted" aria-hidden="true">
        <span>Ticker</span><span>Amount</span><span class="w-28">In</span><span class="w-20"></span>
      </div>
      {#each rows as r, i (i)}
        <div class="grid grid-cols-[1fr_1fr_auto_auto] items-center gap-2">
          <input class="input uppercase" aria-label="Ticker {i + 1}" bind:value={r.ticker} autocomplete="off" spellcheck="false" placeholder={r.name ?? "VTI"} />
          {#if r.by === "dollars"}
            <input class="input" aria-label="Dollar value {i + 1}" inputmode="decimal" bind:value={r.value} placeholder="$0.00" />
          {:else}
            <input class="input" aria-label="Quantity {i + 1}" inputmode="decimal" bind:value={r.quantity} />
          {/if}
          <select class="input w-28" aria-label="Enter holding {i + 1} in" bind:value={r.by}>
            <option value="shares">Shares</option>
            <option value="dollars">Dollars</option>
          </select>
          <button type="button" class="btn-secondary min-h-11 w-20 px-2 text-sm" onclick={() => (rows = rows.filter((_, j) => j !== i))} disabled={rows.length === 1}>
            Remove<span class="sr-only"> holding {i + 1}</span>
          </button>
        </div>
      {/each}
      <button type="button" class="btn-link self-start" onclick={() => (rows = [...rows, newRow()])}>Add a holding</button>
      {#if rows.some((r) => r.by === "dollars")}
        <p class="hint">A dollar value moves with the ticker's price from the day you save it.</p>
      {/if}
    </fieldset>
    <div class="field">
      <label class="label" for="m-cash">Uninvested cash <span class="font-normal text-muted">(optional)</span></label>
      <input id="m-cash" class="input" inputmode="decimal" bind:value={cash} placeholder="$0.00" />
    </div>
    <p class="hint">Prices update daily from public quotes. To bring in many holdings at once, upload a positions file instead.</p>
  {:else if template === "tsp"}
    <fieldset class="flex gap-4">
      <legend class="label mb-2">Enter</legend>
      <label class="flex items-center gap-2"><input type="radio" bind:group={tspByBalance} value={true} /> Dollar balances</label>
      <label class="flex items-center gap-2"><input type="radio" bind:group={tspByBalance} value={false} /> Shares</label>
    </fieldset>
    <div class="grid grid-cols-[4rem_1fr] items-center gap-x-3 gap-y-2">
      {#each CORE as f (f)}
        <label for="tsp-{f}" class="text-sm font-medium">{f} Fund</label>
        {#if tspByBalance}
          <input id="tsp-{f}" class="input" inputmode="decimal" bind:value={tsp[f].balance} placeholder="$0.00" />
        {:else}
          <input id="tsp-{f}" class="input" inputmode="decimal" bind:value={tsp[f].shares} placeholder="0 shares" />
        {/if}
      {/each}
    </div>
    <details class="rounded-xl border border-line p-4" open={TSP_FUND_IDS.slice(5).some((f) => tsp[f]?.shares || tsp[f]?.balance)}>
      <summary class="cursor-pointer font-medium">Lifecycle (L) funds</summary>
      <div class="mt-3 grid grid-cols-[5rem_1fr] items-center gap-x-3 gap-y-2">
        {#each TSP_FUND_IDS.slice(5) as f (f)}
          <label for="tsp-{f.replace(' ', '')}" class="text-sm font-medium">{f}</label>
          {#if tspByBalance}
            <input id="tsp-{f.replace(' ', '')}" class="input" inputmode="decimal" bind:value={tsp[f].balance} placeholder="$0.00" />
          {:else}
            <input id="tsp-{f.replace(' ', '')}" class="input" inputmode="decimal" bind:value={tsp[f].shares} placeholder="0 shares" />
          {/if}
        {/each}
      </div>
    </details>
    <div class="field">
      <label class="label" for="m-roth">Roth share of the account (%)</label>
      <input id="m-roth" class="input w-32" inputmode="decimal" bind:value={roth} />
      <p class="hint">tsp.gov shows your Roth and traditional balances. 0 if it's all traditional.</p>
    </div>
    <p class="hint">
      {tspByBalance
        ? "Between your updates, each fund's balance moves with an index fund that tracks the same index (C with the S&P 500, S with the extended market, I with international stocks, F with bonds; G stays flat). Those values are marked as estimates."
        : "Shares are valued with TSP's daily share prices when they're available. If they aren't, enter dollar balances instead."}
    </p>
  {:else if template === "private"}
    <div class="grid gap-4 sm:grid-cols-2">
      <div class="field">
        <label class="label" for="m-co">Company</label>
        <input id="m-co" class="input" bind:value={company} autocomplete="organization" />
      </div>
      <div class="field">
        <label class="label" for="m-fmv">FMV per share</label>
        <input id="m-fmv" class="input" inputmode="decimal" bind:value={fmv} placeholder="$0.00" />
      </div>
    </div>
    <div class="field">
      <label class="label" for="m-src">Where the FMV comes from</label>
      <select id="m-src" class="input" bind:value={fmvSource}>
        <option value="409a">409A valuation (what the company reports)</option>
        <option value="preferred">Last funding round's preferred price</option>
        <option value="tender">A tender offer or secondary sale</option>
        <option value="other">Something else</option>
      </select>
    </div>
    <fieldset class="flex flex-col gap-4">
      <legend class="label mb-1">Grants</legend>
      {#each grants as g, i (g.id)}
        <div class="rounded-xl border border-line p-4">
          <div class="grid gap-3 sm:grid-cols-3">
            <div class="field">
              <label class="label" for="g-type-{g.id}">Type</label>
              <select id="g-type-{g.id}" class="input" bind:value={g.type}>
                <option value="rsu">RSUs</option>
                <option value="shares">Shares you own</option>
                <option value="iso">ISO options</option>
                <option value="nso">NSO options</option>
              </select>
            </div>
            <div class="field">
              <label class="label" for="g-qty-{g.id}">Number of shares</label>
              <input id="g-qty-{g.id}" class="input" inputmode="numeric" bind:value={g.quantity} />
            </div>
            {#if g.type === "iso" || g.type === "nso"}
              <div class="field">
                <label class="label" for="g-strike-{g.id}">Strike price</label>
                <input id="g-strike-{g.id}" class="input" inputmode="decimal" bind:value={g.strike} placeholder="$0.00" />
              </div>
            {/if}
            {#if g.type === "shares"}
              <div class="field">
                <label class="label" for="g-cost-{g.id}">Total cost <span class="font-normal text-muted">(optional)</span></label>
                <input id="g-cost-{g.id}" class="input" inputmode="decimal" bind:value={g.cost} placeholder="$0.00" aria-describedby="g-cost-hint-{g.id}" />
                <span id="g-cost-hint-{g.id}" class="hint">What you paid for all of them.</span>
              </div>
            {:else}
            <div class="field">
              <label class="label" for="g-start-{g.id}">Vesting start</label>
              <input id="g-start-{g.id}" class="input" type="date" bind:value={g.vestStart} />
            </div>
            <div class="field">
              <label class="label" for="g-cliff-{g.id}">Cliff (months)</label>
              <input id="g-cliff-{g.id}" class="input" inputmode="numeric" bind:value={g.cliffMonths} />
            </div>
            <div class="field">
              <label class="label" for="g-months-{g.id}">Vests over (months)</label>
              <input id="g-months-{g.id}" class="input" inputmode="numeric" bind:value={g.vestMonths} />
            </div>
            {/if}
          </div>
          <button type="button" class="btn-link mt-2 text-sm" onclick={() => (grants = grants.filter((x) => x.id !== g.id))} disabled={grants.length === 1}>
            Remove grant {i + 1}
          </button>
        </div>
      {/each}
      <button type="button" class="btn-link self-start" onclick={() => (grants = [...grants, newGrant()])}>Add a grant</button>
    </fieldset>
    <p class="hint">
      Shares you own and vested RSUs or options count toward your net worth at the FMV (you can exclude the account later). Unvested
      value is shown but not counted.
    </p>
  {/if}

  <div class="grid gap-4 sm:grid-cols-2">
    <div class="field">
      <label class="label" for="m-date">Numbers as of</label>
      <input id="m-date" class="input" type="date" bind:value={date} max={today()} />
    </div>
    {#if showsTax}
      <div class="field">
        <label class="label" for="m-tax">Tax treatment</label>
        <select id="m-tax" class="input" bind:value={taxBucket}>
          {#each Object.entries(TAX_LABELS) as [k, l] (k)}<option value={k}>{l}</option>{/each}
        </select>
      </div>
    {/if}
  </div>

  <p role="alert" class="text-sm text-danger empty:hidden">{error}</p>
  <div class="flex gap-3">
    <button class="btn-primary" disabled={busy}>{busy ? "Saving…" : account ? "Save new values" : "Add account"}</button>
  </div>
</form>
