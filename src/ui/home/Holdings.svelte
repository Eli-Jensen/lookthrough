<script lang="ts">
import { untrack } from "svelte";
import type { HoldingRow } from "../../core/portfolio/summary";
import { ASSET_CLASSES, type AssetClass, CLASS_LABELS, displayTicker } from "../../core/portfolio/types";
import type { Column } from "../../core/table/sort";
import { money, pct, qty } from "../../lib/format";
import { portfolio } from "../../lib/portfolio.svelte";
import { TableSort } from "../../lib/table.svelte";
import ClassifyDialog from "./ClassifyDialog.svelte";
import { CLASS_COLORS } from "./classes";
import FilterBar from "./FilterBar.svelte";
import SortBar from "./SortBar.svelte";
import SortHead from "./SortHead.svelte";

// Everything on this page is for the holdings that match the filter.
const s = $derived(portfolio.shownSummary);
let editing = $state<HoldingRow | null>(null);

const classText = (h: HoldingRow) => {
  const parts = Object.entries(h.mix).filter(([, w]) => (w ?? 0) > 0) as [AssetClass, number][];
  if (parts.length === 1) return CLASS_LABELS[parts[0][0]];
  return parts
    .sort((a, b) => b[1] - a[1])
    .map(([c, w]) => `${Math.round(w * 100)}% ${CLASS_LABELS[c]}`)
    .join(", ");
};
const hasCost = $derived(portfolio.summary.holdings.some((h) => h.costBasis !== undefined));
const gainOf = (h: HoldingRow) => (h.costBasis === undefined ? undefined : h.value - h.costBasis);
const gainRate = (h: HoldingRow) => (h.costBasis ? (h.value - h.costBasis) / h.costBasis : undefined);
const sign = (n: number) => (n > 0.005 ? "+" : n < -0.005 ? "−" : "");
const signed = (g: number | undefined) => (g === undefined ? "–" : `${sign(g)}${money(Math.abs(g))}`);
const signedPct = (r: number | undefined) => (r === undefined ? "–" : `${sign(r * 100)}${Math.abs(r * 100).toFixed(1)}%`);
const firstClass = (h: HoldingRow) => (Object.entries(h.mix).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0]?.[0] ?? "other") as AssetClass;
const label = (h: HoldingRow) => displayTicker(h.ticker) ?? h.name;

const COLUMNS: Column<HoldingRow>[] = [
  { id: "name", label: "Holding", kind: "text", get: label },
  { id: "class", label: "Class", kind: "text", get: (h) => CLASS_LABELS[firstClass(h)] },
  { id: "quantity", label: "Quantity", kind: "number", get: (h) => h.quantity },
  { id: "value", label: "Value", kind: "number", get: (h) => h.value },
  { id: "cost", label: "Cost", kind: "number", get: (h) => h.costBasis },
  { id: "gain", label: "Gain", kind: "number", get: gainOf },
  { id: "rate", label: "Gain %", kind: "number", get: gainRate },
  { id: "share", label: "Share", kind: "number", get: (h) => h.value },
];
const COST = ["cost", "gain", "rate"];
const sort = untrack(() => new TableSort(hasCost ? COLUMNS : COLUMNS.filter((c) => !COST.includes(c.id)), [{ id: "value", dir: "desc" }]));
// An empty linked account has a $0 balance line, which isn't a holding.
const rows = $derived(sort.apply(s.holdings.filter((h) => h.value || !h.key.startsWith("id:balance-"))));

const parts = $derived(ASSET_CLASSES.filter((c) => s.byClass[c] > 0.005).map((c) => ({ c, v: s.byClass[c] })));
const known = $derived(s.holdings.filter((h) => h.costBasis !== undefined));
const cost = $derived(known.reduce((t, h) => t + h.costBasis!, 0));
const gain = $derived(known.reduce((t, h) => t + h.value, 0) - cost);
function pick(c: AssetClass) {
  const f = portfolio.filter;
  portfolio.filter = { ...f, classes: f.classes.includes(c) ? f.classes.filter((x) => x !== c) : [...f.classes, c] };
}
</script>

<section class="card" aria-labelledby="holdings-title">
  <h1 id="holdings-title" class="text-2xl font-semibold">Holdings</h1>
  <p class="hint mt-1 mb-4">The same security in several accounts is shown once. Choose a holding to change its class.</p>
  <FilterBar />

  {#if s.assets > 0}
    <div class="mt-5" aria-live="polite">
      <p class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span class="font-serif text-2xl font-semibold tabular-nums">{money(s.assets)}</span>
        <span class="text-muted">
          in {rows.length} holding{rows.length === 1 ? "" : "s"}{#if portfolio.filtering}, {pct(s.assets, portfolio.summary.assets)} of your assets{/if}
        </span>
        {#if known.length}
          <span class="tabular-nums">{signed(gain)} ({signedPct(cost ? gain / cost : undefined)})
            <span class="text-muted">gain{known.length < rows.length ? ` on the ${known.length} with a known cost` : ""}</span></span>
        {/if}
      </p>
    </div>
    <div class="mt-3 flex h-3 w-full gap-0.5 overflow-hidden rounded" aria-hidden="true">
      {#each parts as p (p.c)}
        <div class="h-full min-w-[3px] basis-0 first:rounded-l last:rounded-r" style:background-color={CLASS_COLORS[p.c]} style:flex-grow={p.v} title="{CLASS_LABELS[p.c]}: {money(p.v)} ({pct(p.v, s.assets)})"></div>
      {/each}
    </div>
    <div class="mt-2 flex flex-wrap gap-x-1 gap-y-1" role="group" aria-label="Show one class">
      {#each parts as p (p.c)}
        <button
          type="button"
          class={["inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2 text-sm hover:bg-paper", portfolio.filter.classes.includes(p.c) && "bg-mint"]}
          aria-pressed={portfolio.filter.classes.includes(p.c)}
          onclick={() => pick(p.c)}
        >
          <span class="size-2.5 rounded-sm" style:background-color={CLASS_COLORS[p.c]}></span>{CLASS_LABELS[p.c]}
          <span class="text-muted tabular-nums">{pct(p.v, s.assets)}</span>
        </button>
      {/each}
    </div>
  {/if}

  <div class="mt-4"><SortBar {sort} always what="holdings" /></div>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (lets keyboard users scroll a wide table) -->
  <div class="table-wrap mt-2" role="region" aria-labelledby="holdings-title" tabindex="0">
    <table class="holdings w-full text-sm">
      <thead>
        <tr class="text-left text-muted">
          <SortHead {sort} id="name" class="pr-3" />
          <SortHead {sort} id="class" class="pr-3" />
          <SortHead {sort} id="quantity" right class="pr-3" />
          <SortHead {sort} id="value" right class="pr-3" />
          {#if hasCost && sort.columns.length > 5}
            <SortHead {sort} id="cost" right class="pr-3" />
            <SortHead {sort} id="gain" right class="pr-3" />
            <SortHead {sort} id="rate" right class="pr-3" />
          {/if}
          <SortHead {sort} id="share" right>{portfolio.filtering ? "Share of these" : "Share"}</SortHead>
        </tr>
      </thead>
      <tbody>
        {#each rows as h (h.key)}
          {@const shown = displayTicker(h.ticker)}
          <tr class="border-t border-line">
            <th scope="row" class="py-2.5 pr-3 text-left font-normal">
              <button type="button" class="text-left hover:underline" onclick={() => (editing = h)}>
                <span class="font-medium">{shown ?? h.name}</span>
                {#if shown && h.name && !h.ticker?.startsWith("TSP:") && h.name !== shown}<span class="block text-muted">{h.name}</span>{/if}
              </button>
              {#if h.accounts.length > 1}<span class="block text-xs text-muted">{h.accounts.length} accounts</span>{/if}
            </th>
            <td class="py-2.5 pr-3" data-label="Class">
              <span class="mr-1.5 inline-block size-2.5 rounded-sm" style:background-color={CLASS_COLORS[firstClass(h)]}></span>{classText(h)}
              {#if h.how === "unknown"}<span class="ml-1 rounded bg-amber-bg px-1.5 text-xs text-amber">needs review</span>{/if}
              {#if (h.how === "plaid" || h.how === "quote") && h.note}<span class="block text-xs text-muted">{h.note}</span>{/if}
            </td>
            <td class="py-2.5 pr-3 text-right tabular-nums" data-label="Quantity">{h.quantity === undefined ? "–" : qty(h.quantity)}</td>
            <td class="py-2.5 pr-3 text-right tabular-nums" data-label="Value">{money(h.value)}</td>
            {#if hasCost && sort.columns.length > 5}
              <td class="py-2.5 pr-3 text-right tabular-nums" data-label="Cost">{h.costBasis === undefined ? "–" : money(h.costBasis)}</td>
              <td class="py-2.5 pr-3 text-right tabular-nums" data-label="Gain">{signed(gainOf(h))}</td>
              <td class="py-2.5 pr-3 text-right tabular-nums" data-label="Gain %">{signedPct(gainRate(h))}</td>
            {/if}
            <td class="py-2.5 text-right tabular-nums text-muted" data-label="Share">{pct(h.value, s.assets)}</td>
          </tr>
        {:else}
          <tr><td colspan={sort.columns.length} class="py-6 text-center text-muted">{portfolio.filtering ? "No holdings match." : "No holdings yet."}</td></tr>
        {/each}
      </tbody>
    </table>
  </div>
</section>

<ClassifyDialog bind:holding={editing} />
