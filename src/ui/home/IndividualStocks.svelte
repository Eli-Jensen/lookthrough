<script lang="ts">
// Stocks held directly that no fund covers: what they add up to, and which ones they are.
import { AGAINST, type Against, canCompare, type DirectStock, directStocks, isCovered } from "../../core/lookthrough/apart";
import { SECTOR_LABELS } from "../../core/lookthrough/sectors";
import type { Column } from "../../core/table/sort";
import { date, money, pct } from "../../lib/format";
import { portfolio } from "../../lib/portfolio.svelte";
import { TableSort } from "../../lib/table.svelte";
import FilterBar from "./FilterBar.svelte";
import SortBar from "./SortBar.svelte";
import SortHead from "./SortHead.svelte";

let against = $state<Against>("mine");
let all = $state(false);

const assets = $derived(portfolio.shownSummary.assets);
const doc = $derived(portfolio.funds);
const r = $derived(canCompare(doc) ? directStocks(portfolio.shown, portfolio.view, portfolio.rules, doc) : null);
const apart = $derived(r?.stocks.filter((s) => !isCovered(s, against)) ?? []);
const value = $derived(apart.reduce((t, s) => t + s.value, 0));
const files = $derived(
  doc
    ? Object.entries(doc.funds)
        .filter(([, f]) => f.mix.stocks > 0)
        .map(([t]) => t)
        .sort()
    : [],
);
const who = $derived(
  { mine: "the S&P 500 or any fund you own", sp500: "the S&P 500", all: `any of the ${files.length} stock funds on file` }[against],
);

const COLUMNS: Column<DirectStock>[] = [
  { id: "name", label: "Stock", kind: "text", get: (s) => s.ticker ?? s.name },
  { id: "sector", label: "Sector", kind: "text", get: (s) => SECTOR_LABELS[s.sector] },
  { id: "value", label: "Value", kind: "number", get: (s) => s.value },
  { id: "share", label: "Share of assets", kind: "number", get: (s) => s.value },
  { id: "through", label: "Also through your funds", kind: "number", get: (s) => s.through },
  { id: "holders", label: "Funds that hold it", kind: "number", get: (s) => s.holders.length },
];
const sort = new TableSort(COLUMNS, [{ id: "value", dir: "desc" }]);
const rows = $derived(sort.apply(all ? (r?.stocks ?? []) : apart));
// SPY stands for the index here, whether or not you own it.
const holderText = (s: DirectStock) => s.holders.map((t) => (t === "SPY" ? "S&P 500" : t)).join(", ");
</script>

<div class="mb-4"><FilterBar /></div>
<section class="card" aria-labelledby="stocks-title">
  <h1 id="stocks-title" class="text-2xl font-semibold">Individual stocks outside your funds</h1>
  {#if !r}
    <p class="hint mt-2">
      The full lists of what funds hold aren't on this site yet. (Run <code>bun pipeline/funds/build.ts</code> with SPY and your fund
      tickers.)
    </p>
  {:else if !r.stocks.length}
    <p class="hint mt-2">{portfolio.filtering ? "No individual stocks match the filter." : "You don't hold any individual stocks."}</p>
  {:else}
    <p class="hint mt-1">Stocks you hold directly that the funds you choose here don't hold.</p>
    <div class="mt-4 flex flex-wrap items-center gap-2" role="group" aria-label="Not held by">
      <span class="text-sm text-muted" aria-hidden="true">Not held by</span>
      {#each AGAINST as a (a.id)}
        <button
          type="button"
          class={["min-h-11 rounded-xl border px-4 text-sm", against === a.id ? "border-pine bg-pine text-card" : "border-line"]}
          aria-pressed={against === a.id}
          onclick={() => (against = a.id)}>{a.label}</button
        >
      {/each}
    </div>

    <div class="mt-5" aria-live="polite">
      <p class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span class="font-serif text-3xl font-semibold tabular-nums">{pct(value, assets)}</span>
        <span class="text-muted">of {portfolio.filtering ? "the assets that match" : "your assets"}: {money(value)} in {apart.length} stock{apart.length === 1 ? "" : "s"}</span>
      </p>
      <p class="mt-1">
        {#if apart.length}
          {apart.length === 1 ? "It isn't" : "They aren't"} in {who}. That's {pct(value, r.total)} of the {money(r.total)} you hold in individual stocks.
        {:else}
          Every individual stock you hold is also in {who}.
        {/if}
      </p>
    </div>
    <div class="mt-3 flex h-3 w-full gap-0.5 overflow-hidden rounded bg-line" aria-hidden="true">
      {#if value > 0}<div class="h-full bg-pine-600" style:width="{(value / r.total) * 100}%"></div>{/if}
    </div>
    <p class="hint mt-1 flex flex-wrap justify-between gap-x-4" aria-hidden="true">
      <span>Outside: {money(value)}</span><span>Covered: {money(r.total - value)}</span>
    </p>

    <label class="mt-4 inline-flex min-h-11 items-center gap-2 text-sm">
      <input type="checkbox" class="size-5 accent-pine" bind:checked={all} /> Also list the covered stocks ({r.stocks.length - apart.length})
    </label>
    <SortBar {sort} always what="individual stocks" />
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (lets keyboard users scroll a wide table) -->
    <div class="table-wrap mt-2" role="region" aria-labelledby="stocks-title" tabindex="0">
      <table class="holdings w-full text-sm">
        <thead>
          <tr class="text-left text-muted">
            <SortHead {sort} id="name" class="pr-3" />
            <SortHead {sort} id="sector" class="pr-3" />
            <SortHead {sort} id="value" right class="pr-3" />
            <SortHead {sort} id="share" right class="pr-3" />
            <SortHead {sort} id="through" right class="pr-3" />
            <SortHead {sort} id="holders" />
          </tr>
        </thead>
        <tbody>
          {#each rows as s (s.key)}
            <tr class="border-t border-line">
              <th scope="row" class="py-2.5 pr-3 text-left font-normal">
                <span class="font-medium">{s.ticker ?? s.name}</span>
                {#if all && !isCovered(s, against)}<span class="ml-1 rounded bg-mint px-1.5 text-xs text-pine">outside</span>{/if}
                {#if s.ticker && s.name !== s.ticker}<span class="block text-muted">{s.name}</span>{/if}
              </th>
              <td class="py-2.5 pr-3" data-label="Sector">{SECTOR_LABELS[s.sector]}</td>
              <td class="py-2.5 pr-3 text-right tabular-nums" data-label="Value">{money(s.value)}</td>
              <td class="py-2.5 pr-3 text-right tabular-nums text-muted" data-label="Share of assets">{pct(s.value, assets)}</td>
              <td class="py-2.5 pr-3 text-right tabular-nums" data-label="Also through your funds" title={Object.entries(s.mine).map(([t, v]) => `${t}: ${money(v)}`).join(", ") || undefined}>{Object.keys(s.mine).length ? money(s.through) : "–"}</td>
              <td class="py-2.5 text-muted" data-label="Funds that hold it">{holderText(s) || "None on file"}</td>
            </tr>
          {:else}
            <tr><td colspan={COLUMNS.length} class="py-6 text-center text-muted">None: they're all covered.</td></tr>
          {/each}
        </tbody>
      </table>
    </div>

    <ul class="hint mt-4 flex flex-col gap-1">
      {#if r.unchecked.length}
        <li><strong class="font-semibold">Not checked:</strong> {r.unchecked.join(", ")}. {r.unchecked.length === 1 ? "This fund's" : "These funds'"} holdings aren't on file, so a stock above could be inside.</li>
      {/if}
      <li>
        Checked against what {files.join(", ")} reported to the SEC{#if r.oldestReport}, as of {date(r.oldestReport)} or later{/if}. Other
        ETFs aren't checked, and a newly listed stock may be missing from a report.
      </li>
      <li>Being outside your funds means a stock adds something they don't. It doesn't say whether it's a good one to own.</li>
    </ul>
  {/if}
</section>
