<script lang="ts">
// What your funds charge per year, from their expense ratios.
import { BENCHMARKS } from "../../core/lookthrough/compare";
import { expenseRatio, type FeeRow, feeReport } from "../../core/lookthrough/fees";
import { feePct, money, money0, pct } from "../../lib/format";
import { portfolio } from "../../lib/portfolio.svelte";
import { TableSort } from "../../lib/table.svelte";
import SortBar from "./SortBar.svelte";
import SortHead from "./SortHead.svelte";

const r = $derived(feeReport(portfolio.shown, portfolio.rules, portfolio.funds));
const others = $derived(
  BENCHMARKS.flatMap((b) => {
    const ratio = expenseRatio(b.ticker, portfolio.funds);
    return ratio === undefined ? [] : [`${b.ticker} ${money0(r.value * ratio)}`];
  }),
);
const sort = new TableSort<FeeRow>(
  [
    { id: "fund", label: "Fund", kind: "text", get: (f) => f.label },
    { id: "value", label: "You hold", kind: "number", get: (f) => f.value },
    { id: "fee", label: "Fee", kind: "number", get: (f) => f.ratio },
    { id: "cost", label: "A year", kind: "number", get: (f) => f.cost },
    { id: "share", label: "Of total", kind: "number", get: (f) => f.cost },
  ],
  [{ id: "cost", dir: "desc" }],
);
</script>

{#if portfolio.funds?.fees && (r.rows.length || r.unknown.length)}
  <section class="card mt-6" aria-labelledby="fees-title">
    <h2 id="fees-title" class="text-xl font-semibold">What your funds charge</h2>
    {#if r.rows.length}
      <p class="mt-3 flex flex-wrap items-baseline gap-x-3">
        <span class="font-serif text-3xl font-semibold tabular-nums">{money0(r.cost)}</span>
        <span class="text-muted">a year, {feePct(r.ratio)} of the {money0(r.value)} you hold in funds</span>
      </p>
      <p class="hint mt-2">
        Funds take this out of their price a little each day, so it never appears on a statement.
        {#if others.length}The same money in a single fund would cost: {others.join(", ")} a year.{/if}
      </p>
      <details class="mt-4">
        <summary class="min-h-11 cursor-pointer content-center text-sm font-medium">Show each fund</summary>
        <SortBar {sort} what="fund fees" />
        <table class="mt-1 w-full text-sm">
          <caption class="sr-only">Yearly cost of each fund</caption>
          <thead class="text-left text-muted">
            <tr>
              <SortHead {sort} id="fund" />
              <SortHead {sort} id="value" right class="hidden pr-3 sm:table-cell" />
              <SortHead {sort} id="fee" right class="pr-3" />
              <SortHead {sort} id="cost" right class="pr-3" />
              <SortHead {sort} id="share" right />
            </tr>
          </thead>
          <tbody>
            {#each sort.apply(r.rows) as f (f.key)}
              <tr class="border-t border-line">
                <th scope="row" class="py-2 pr-3 text-left font-normal">
                  <span class="font-medium">{f.label}</span>
                  {#if f.name && f.name !== f.label && !f.key.startsWith("TSP:")}<span class="hidden text-muted sm:block">{f.name}</span>{/if}
                </th>
                <td class="hidden py-2 pr-3 text-right tabular-nums text-muted sm:table-cell">{money0(f.value)}</td>
                <td class="py-2 pr-3 text-right tabular-nums">{feePct(f.ratio)}</td>
                <td class="py-2 pr-3 text-right tabular-nums">{money(f.cost)}</td>
                <td class="py-2 text-right tabular-nums text-muted">{pct(f.cost, r.cost)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </details>
    {/if}
    <p class="hint mt-3">
      {#if r.unknown.length}No fee on file, so not counted: {r.unknown.map((u) => `${u.label} (${money0(u.value)})`).join(", ")}.{/if}
      Fees are from each fund's latest prospectus filed with the SEC, after waivers{#if r.rows.some((f) => f.key.startsWith("TSP:"))}; TSP fees are its 2025 averages{/if}. Advisory and trading fees aren't included.
    </p>
  </section>
{/if}
