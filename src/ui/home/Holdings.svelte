<script lang="ts">
import type { HoldingRow } from "../../core/portfolio/summary";
import { type AssetClass, CLASS_LABELS, displayTicker } from "../../core/portfolio/types";
import { money, pct, qty } from "../../lib/format";
import { portfolio } from "../../lib/portfolio.svelte";
import ClassifyDialog from "./ClassifyDialog.svelte";
import { CLASS_COLORS } from "./classes";

const s = $derived(portfolio.summary);
let filter = $state("");
let editing = $state<HoldingRow | null>(null);

const rows = $derived(
  s.holdings.filter((h) => {
    const q = filter.trim().toLowerCase();
    return !q || h.ticker?.toLowerCase().includes(q) || h.name?.toLowerCase().includes(q);
  }),
);

const classText = (h: HoldingRow) => {
  const parts = Object.entries(h.mix).filter(([, w]) => (w ?? 0) > 0) as [AssetClass, number][];
  if (parts.length === 1) return CLASS_LABELS[parts[0][0]];
  return parts
    .sort((a, b) => b[1] - a[1])
    .map(([c, w]) => `${Math.round(w * 100)}% ${CLASS_LABELS[c]}`)
    .join(", ");
};
const hasCost = $derived(s.holdings.some((h) => h.costBasis !== undefined));
const gain = (h: HoldingRow) => {
  if (h.costBasis === undefined) return "–";
  const g = h.value - h.costBasis;
  const sign = g > 0.005 ? "+" : g < -0.005 ? "−" : "";
  const rate = h.costBasis > 0 ? ` (${sign}${Math.abs((g / h.costBasis) * 100).toFixed(1)}%)` : "";
  return `${sign}${money(Math.abs(g))}${rate}`;
};
const firstClass = (h: HoldingRow) => (Object.entries(h.mix).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0]?.[0] ?? "other") as AssetClass;
</script>

<section class="card" aria-labelledby="holdings-title">
  <div class="flex flex-wrap items-end justify-between gap-3">
    <div>
      <h1 id="holdings-title" class="text-2xl font-semibold">Holdings</h1>
      <p class="hint mt-1">The same security in several accounts is shown once. Choose a row to change its class.</p>
    </div>
    <label class="field w-full sm:w-64">
      <span class="label">Filter</span>
      <input class="input" type="search" bind:value={filter} placeholder="Ticker or name" />
    </label>
  </div>

  <!-- svelte-ignore a11y_no_noninteractive_tabindex (lets keyboard users scroll a wide table) -->
  <div class="table-wrap mt-5" role="region" aria-labelledby="holdings-title" tabindex="0">
    <table class="holdings w-full text-sm">
      <thead>
        <tr class="text-left text-muted">
          <th scope="col" class="py-2 pr-3 font-medium">Holding</th>
          <th scope="col" class="py-2 pr-3 font-medium">Class</th>
          <th scope="col" class="py-2 pr-3 text-right font-medium">Quantity</th>
          <th scope="col" class="py-2 pr-3 text-right font-medium">Value</th>
          {#if hasCost}
            <th scope="col" class="py-2 pr-3 text-right font-medium">Cost</th>
            <th scope="col" class="py-2 pr-3 text-right font-medium">Gain</th>
          {/if}
          <th scope="col" class="py-2 text-right font-medium">Share</th>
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
            {#if hasCost}
              <td class="py-2.5 pr-3 text-right tabular-nums" data-label="Cost">{h.costBasis === undefined ? "–" : money(h.costBasis)}</td>
              <td class="py-2.5 pr-3 text-right tabular-nums" data-label="Gain">{gain(h)}</td>
            {/if}
            <td class="py-2.5 text-right tabular-nums text-muted" data-label="Share">{pct(h.value, s.assets)}</td>
          </tr>
        {:else}
          <tr><td colspan={hasCost ? 7 : 5} class="py-6 text-center text-muted">{filter ? "No holdings match." : "No holdings yet."}</td></tr>
        {/each}
      </tbody>
    </table>
  </div>
</section>

<ClassifyDialog bind:holding={editing} />
