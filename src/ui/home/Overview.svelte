<script lang="ts">
import { REAL_LABELS } from "../../core/portfolio/manual";
import { TAX_LABELS, type TaxBucket } from "../../core/portfolio/types";
import { clock } from "../../lib/clock.svelte";
import { ago, money, money0, pct } from "../../lib/format";
import { portfolio } from "../../lib/portfolio.svelte";
import { TableSort } from "../../lib/table.svelte";
import Allocation from "./Allocation.svelte";
import Fees from "./Fees.svelte";
import FilterBar from "./FilterBar.svelte";
import RefreshAll from "./RefreshAll.svelte";
import SortBar from "./SortBar.svelte";
import SortHead from "./SortHead.svelte";
import TargetsDialog from "./TargetsDialog.svelte";

let targetsOpen = $state(false);

const s = $derived(portfolio.summary);
const empty = $derived(portfolio.stored.length === 0);
const oldest = $derived(
  [...(portfolio.plaid?.items ?? [])].sort((a, b) => (a.dataAsOf ?? a.lastSync ?? "").localeCompare(b.dataAsOf ?? b.lastSync ?? ""))[0],
);
// What the "not sellable today" number is made of, in words.
const illiquidKinds = $derived(
  [
    ...new Set(
      portfolio.view
        .filter((a) => !a.excluded && a.positions.some((p) => p.illiquid && p.value))
        .map((a) =>
          a.manual?.template === "private" ? "Private stock" : a.manual?.template === "real" ? REAL_LABELS[a.manual.kind] : a.name,
        ),
    ),
  ].join(", "),
);
// Everything below the headline follows the filter; net worth doesn't.
const f = $derived(portfolio.shownSummary);
const taxRows = $derived((Object.entries(f.byTax) as [TaxBucket, number][]).filter(([, v]) => Math.abs(v) > 0.005));
const taxSort = new TableSort<[TaxBucket, number]>(
  [
    { id: "tax", label: "Treatment", kind: "text", get: ([k]) => TAX_LABELS[k] },
    { id: "value", label: "Amount", kind: "number", get: ([, v]) => v },
    { id: "share", label: "Share", kind: "number", get: ([, v]) => v },
  ],
  [{ id: "value", dir: "desc" }],
);
</script>

{#if empty}
  <section class="card">
    <h1 class="text-3xl font-semibold">Add your first account</h1>
    <p class="mt-2 text-muted">
      Connect a brokerage or bank with Plaid, upload a positions file, or enter an account by hand (an HSA, TSP, private company
      stock, crypto, a home). Everything is encrypted on this device before it's saved.
    </p>
    <a class="btn-primary mt-6" href="#/accounts">Add an account</a>
  </section>
{:else}
  <section aria-labelledby="nw" class="card">
    <h1 id="nw" class="text-sm font-medium tracking-wide text-muted uppercase">Net worth</h1>
    <p class="mt-1 font-serif text-4xl font-semibold tabular-nums sm:text-5xl" class:text-muted={portfolio.syncing}>{money0(s.netWorth)}</p>
    <dl class="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
      <div class="rounded-xl bg-paper p-4">
        <dt class="text-sm text-muted">Assets</dt>
        <dd class="mt-1 text-lg font-medium tabular-nums">{money0(s.assets)}</dd>
      </div>
      <div class="rounded-xl bg-paper p-4">
        <dt class="text-sm text-muted">Owed</dt>
        <dd class="mt-1 text-lg font-medium tabular-nums">{money0(s.liabilities)}</dd>
      </div>
      <div class="rounded-xl bg-paper p-4">
        <dt class="text-sm text-muted">Cash &amp; equivalents</dt>
        <dd class="mt-1 text-lg font-medium tabular-nums">{money0(s.cash)}</dd>
        <dd class="text-sm text-muted tabular-nums">{pct(s.cash, s.assets)} of assets</dd>
      </div>
      <div class="rounded-xl bg-paper p-4">
        <dt class="text-sm text-muted">Not sellable today</dt>
        <dd class="mt-1 text-lg font-medium tabular-nums">{money0(s.illiquid)}</dd>
        <dd class="text-sm text-muted">{illiquidKinds || "Private stock, a home, a car"}</dd>
      </div>
    </dl>
    <p class="hint mt-4 flex flex-wrap items-center gap-x-3 gap-y-1">
      {#if portfolio.plaid?.items.length}
        <span>
          {#if oldest}Oldest account data: {oldest.institution || "a connection"}, {ago(oldest.dataAsOf ?? oldest.lastSync, clock.now)}.{/if}
        </span>
        <RefreshAll class="btn-link inline-flex min-h-0 items-center gap-1.5 disabled:opacity-50" />
      {/if}
      {#if portfolio.prices}
        <span>Prices updated {ago(portfolio.prices.fetchedAt, clock.now)}.</span>
        <button type="button" class="btn-link min-h-0" disabled={portfolio.pricing} onclick={() => portfolio.refreshPrices()}>
          {portfolio.pricing ? "Updating…" : "Refresh prices"}
        </button>
      {/if}
    </p>
    {#each portfolio.problems.filter((p) => !p.startsWith("sync:")) as p (p)}
      <p class="mt-3 rounded-xl bg-amber-bg px-4 py-2 text-sm text-amber">{p.slice(p.indexOf(":") + 1)}</p>
    {/each}
  </section>

  <div class="mt-6"><FilterBar note="Net worth above still counts everything." /></div>

  <div class="mt-4 grid gap-6 lg:grid-cols-[3fr_2fr]">
    <section aria-labelledby="alloc" class="card">
      <div class="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 id="alloc" class="text-xl font-semibold">What you own</h2>
        <button type="button" class="btn-link text-sm" onclick={() => (targetsOpen = true)}>
          {portfolio.targets ? "Edit target mix" : "Set a target mix"}
        </button>
      </div>
      <p class="hint mt-1">Share of {money(f.assets)} in assets{portfolio.filtering ? " that match" : ""}. Funds that mix classes are split by their allocation.</p>
      <div class="mt-4"><Allocation byClass={f.byClass} total={f.assets} targets={portfolio.filtering ? null : portfolio.targets} /></div>
    </section>

    <section aria-labelledby="tax" class="card">
      <h2 id="tax" class="text-xl font-semibold">By tax treatment</h2>
      <div class="mt-3"><SortBar sort={taxSort} what="tax treatments" /></div>
      <table class="mt-1 w-full text-sm">
        <caption class="sr-only">Assets by tax treatment</caption>
        <thead class="text-left text-muted">
          <tr><SortHead sort={taxSort} id="tax" /><SortHead sort={taxSort} id="value" right /><SortHead sort={taxSort} id="share" right /></tr>
        </thead>
        <tbody>
          {#each taxSort.apply(taxRows) as [k, v] (k)}
            <tr class="border-t border-line">
              <th scope="row" class="py-2 text-left font-normal">{TAX_LABELS[k]}</th>
              <td class="py-2 text-right tabular-nums">{money(v)}</td>
              <td class="w-16 py-2 text-right tabular-nums text-muted">{pct(v, f.assets)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
      {#if s.review.length}
        <a class="btn-secondary mt-6 w-full" href="#/review">{s.review.length} item{s.review.length === 1 ? "" : "s"} need review</a>
      {/if}
    </section>
  </div>
  <Fees />
{/if}

<TargetsDialog bind:open={targetsOpen} />
