<script lang="ts">
// Every company you own that isn't in the S&P 500, held directly or inside a fund.
import { canList, type OutsideRow, outsideCsv, outsideIndex } from "../../core/lookthrough/outside";
import { SECTOR_LABELS } from "../../core/lookthrough/sectors";
import type { Column } from "../../core/table/sort";
import { date, money, pct } from "../../lib/format";
import { portfolio } from "../../lib/portfolio.svelte";
import { TableSort } from "../../lib/table.svelte";
import FilterBar from "./FilterBar.svelte";
import SortBar from "./SortBar.svelte";
import SortHead from "./SortHead.svelte";

const PAGE = 50;
let text = $state("");
let limit = $state(PAGE);

const assets = $derived(portfolio.shownSummary.assets);
const doc = $derived(portfolio.funds);
const o = $derived(canList(doc) ? outsideIndex(portfolio.shown, portfolio.rules, doc) : null);
const unchecked = $derived(Object.entries(o?.unchecked ?? {}).sort((a, b) => b[1] - a[1]));

const count = new Intl.NumberFormat("en-US");
const share = new Intl.NumberFormat("en-US", { style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Small holdings need the extra digit: a fund's hundredth company is often under 0.1%. */
const pct2 = (n: number) => (!assets ? "–" : n > 0 && n / assets < 0.00005 ? "<0.01%" : share.format(n / assets));
const small = (n: number) => (n > 0 && n < 0.01 ? "<$0.01" : money(n));

const COLUMNS: Column<OutsideRow>[] = [
  { id: "name", label: "Company", kind: "text", get: (r) => r.ticker ?? r.name },
  { id: "sector", label: "Sector", kind: "text", get: (r) => SECTOR_LABELS[r.sector] },
  { id: "value", label: "Total", kind: "number", get: (r) => r.value },
  { id: "share", label: "Share of assets", kind: "number", get: (r) => r.value },
  { id: "direct", label: "Held directly", kind: "number", get: (r) => r.direct },
  { id: "through", label: "Through funds", kind: "number", get: (r) => r.value - r.direct },
];
const sort = new TableSort(COLUMNS, [{ id: "value", dir: "desc" }]);
const matching = $derived.by(() => {
  const q = text.trim().toLowerCase();
  const rows = o?.rows ?? [];
  return q ? rows.filter((r) => [r.ticker, r.name, SECTOR_LABELS[r.sector]].some((x) => x?.toLowerCase().includes(q))) : rows;
});
const found = $derived(matching.reduce((t, r) => t + r.value, 0));
const rows = $derived(sort.apply(matching));
const via = (r: OutsideRow) =>
  Object.entries(r.funds)
    .sort((a, b) => b[1] - a[1])
    .map(([f, v]) => `${f} ${small(v)}`)
    .join(", ");

function download() {
  if (!o) return;
  const url = URL.createObjectURL(new Blob([outsideCsv(o, assets)], { type: "text/csv" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: "outside-sp500.csv" });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
</script>

<div class="mb-4"><FilterBar /></div>
<section class="card" aria-labelledby="outside-title">
  <h1 id="outside-title" class="text-2xl font-semibold">Stocks outside the S&P 500</h1>
  {#if !o}
    <p class="hint mt-2">
      The full lists of what funds hold aren't on this site yet. (Run <code>bun pipeline/funds/build.ts</code> with your fund tickers.)
    </p>
  {:else if !o.rows.length}
    <p class="hint mt-2">{portfolio.filtering ? "Nothing outside the S&P 500 matches the filter." : "You don't own anything outside the S&P 500."}</p>
  {:else}
    <p class="hint mt-1">Every company you own that isn't in the index, held directly or inside a fund.</p>
    <p class="mt-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <span class="font-serif text-3xl font-semibold tabular-nums">{money(o.total)}</span>
      <span class="text-muted">{pct(o.total, assets)} of {portfolio.filtering ? "the assets that match" : "your assets"}, in {count.format(o.rows.length)} {o.rows.length === 1 ? "company" : "companies"}</span>
    </p>

    <h2 id="outside-where" class="mt-6 text-lg font-semibold">Where it comes from</h2>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (lets keyboard users scroll a wide table) -->
    <div class="table-wrap mt-1" role="region" aria-labelledby="outside-where" tabindex="0">
      <table class="holdings w-full text-sm">
        <thead>
          <tr class="text-left text-muted">
            <th scope="col" class="pr-3 font-medium">Source</th>
            <th scope="col" class="pr-3 text-right font-medium">You own</th>
            <th scope="col" class="pr-3 text-right font-medium">Outside the S&P 500</th>
            <th scope="col" class="pr-3 text-right font-medium">Part of it outside</th>
            <th scope="col" class="text-right font-medium">Companies</th>
          </tr>
        </thead>
        <tbody>
          {#if o.direct > 0}
            <tr class="border-t border-line">
              <th scope="row" class="py-2 pr-3 text-left font-medium">Held directly</th>
              <td class="py-2 pr-3 text-right text-muted" data-label="You own">–</td>
              <td class="py-2 pr-3 text-right tabular-nums" data-label="Outside the S&P 500">{money(o.direct)}</td>
              <td class="py-2 pr-3 text-right text-muted" data-label="Part of it outside">–</td>
              <td class="py-2 text-right tabular-nums" data-label="Companies">{o.rows.filter((r) => r.direct > 0).length}</td>
            </tr>
          {/if}
          {#each o.byFund as f (f.via)}
            <tr class="border-t border-line">
              <th scope="row" class="py-2 pr-3 text-left font-medium">{f.via}</th>
              <td class="py-2 pr-3 text-right tabular-nums text-muted" data-label="You own">{money(f.value)}</td>
              <td class="py-2 pr-3 text-right tabular-nums" data-label="Outside the S&P 500">{money(f.outside)}</td>
              <td class="py-2 pr-3 text-right tabular-nums text-muted" data-label="Part of it outside">{pct(f.outside, f.value)}</td>
              <td class="py-2 text-right tabular-nums" data-label="Companies">{count.format(f.companies)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>

    <h2 id="outside-list" class="mt-8 text-lg font-semibold">Every company</h2>
    <div class="mt-2 flex flex-wrap items-center gap-3">
      <input class="input min-h-11 w-full text-sm sm:w-64" type="search" aria-label="Find a company" placeholder="Company, ticker or sector" bind:value={text} oninput={() => (limit = PAGE)} />
      <button type="button" class="btn-secondary" onclick={download}>Download all as CSV</button>
    </div>
    {#if text.trim()}
      <p class="mt-2 text-sm" role="status">{count.format(matching.length)} {matching.length === 1 ? "company" : "companies"} found: {money(found)}, {pct2(found)} of assets</p>
    {/if}
    <SortBar {sort} always what="companies" />
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (lets keyboard users scroll a wide table) -->
    <div class="table-wrap mt-2" role="region" aria-labelledby="outside-list" tabindex="0">
      <table class="holdings w-full text-sm">
        <thead>
          <tr class="text-left text-muted">
            <SortHead {sort} id="name" class="pr-3" />
            <SortHead {sort} id="sector" class="pr-3" />
            <SortHead {sort} id="value" right class="pr-3" />
            <SortHead {sort} id="share" right class="pr-3" />
            <SortHead {sort} id="direct" right class="pr-3" />
            <SortHead {sort} id="through" />
          </tr>
        </thead>
        <tbody>
          {#each rows.slice(0, limit) as r (r.key)}
            <tr class="border-t border-line">
              <th scope="row" class="py-2.5 pr-3 text-left font-normal">
                <span class="font-medium">{r.ticker ?? r.name}</span>
                {#if r.ticker && r.name !== r.ticker}<span class="block text-muted">{r.name}</span>{/if}
              </th>
              <td class="py-2.5 pr-3" data-label="Sector">{SECTOR_LABELS[r.sector]}</td>
              <td class="py-2.5 pr-3 text-right tabular-nums" data-label="Total">{small(r.value)}</td>
              <td class="py-2.5 pr-3 text-right tabular-nums text-muted" data-label="Share of assets">{pct2(r.value)}</td>
              <td class="py-2.5 pr-3 text-right tabular-nums" data-label="Held directly">{r.direct ? money(r.direct) : "–"}</td>
              <td class="py-2.5 text-muted tabular-nums" data-label="Through funds">{via(r) || "–"}</td>
            </tr>
          {:else}
            <tr><td colspan={COLUMNS.length} class="py-6 text-center text-muted">No companies match.</td></tr>
          {/each}
        </tbody>
      </table>
    </div>
    <p class="mt-3 flex flex-wrap items-center gap-x-4 text-sm text-muted">
      {count.format(Math.min(limit, rows.length))} of {count.format(rows.length)} shown
      {#if rows.length > limit}<button type="button" class="btn-link text-sm" onclick={() => (limit += 200)}>Show 200 more</button>{/if}
    </p>

    <ul class="hint mt-4 flex flex-col gap-1">
      {#if unchecked.length}
        <li><strong class="font-semibold">Not checked:</strong> {unchecked.map(([t, v]) => `${t} (${money(v)})`).join(", ")}. What {unchecked.length === 1 ? "it holds isn't" : "they hold isn't"} on file, so the total may be low.</li>
      {/if}
      <li>
        S&P 500 members as of {date(doc?.sp500?.asOf)}, from Wikipedia's list.{#if o.oldestReport}{' '}Fund holdings are from their latest SEC reports, dated {date(o.oldestReport)} or later, priced at what your shares are worth now.{/if}
      </li>
      {#if o.gone >= 0.01}<li>Left out: {money(o.gone)} in companies that have been bought or delisted since those reports.</li>{/if}
      <li>A company with several share classes is listed once. TSP funds use index funds that track the same index. Private company stock isn't counted.</li>
    </ul>
  {/if}
</section>
