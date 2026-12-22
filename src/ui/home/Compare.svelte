<script lang="ts">
// Your portfolio next to "buy one broad fund and hold it": asset classes, sectors, companies.
import { BENCHMARKS, type Benchmark, type CompanyDiff, compare, type Diff } from "../../core/lookthrough/compare";
import { expenseRatio } from "../../core/lookthrough/fees";
import { SECTOR_LABELS, type Sector } from "../../core/lookthrough/sectors";
import { type AssetClass, CLASS_LABELS } from "../../core/portfolio/types";
import type { Column } from "../../core/table/sort";
import { date, feePct, pct, points } from "../../lib/format";
import { portfolio } from "../../lib/portfolio.svelte";
import { type AnySort, TableSort } from "../../lib/table.svelte";
import SortBar from "./SortBar.svelte";
import SortHead from "./SortHead.svelte";

const offered = $derived(BENCHMARKS.filter((b) => portfolio.funds?.funds[b.ticker]));
let picked = $state<Benchmark>("VT");
const bench = $derived(offered.find((b) => b.ticker === picked) ?? offered[0]);
const fund = $derived(bench ? portfolio.funds?.funds[bench.ticker] : undefined);

const c = $derived(bench && fund ? compare(portfolio.shownSummary, portfolio.shownLook, bench.ticker, fund) : null);

const known = $derived(c?.sectors.filter((x) => x.key !== "unknown") ?? []);
const most = $derived([...known].sort((a, b) => b.diff - a.diff)[0]);
const least = $derived([...known].sort((a, b) => a.diff - b.diff)[0]);
const top = $derived(Math.max(0.01, ...(c?.sectors.flatMap((x) => [x.mine, x.theirs]) ?? [])));
const fee = $derived(bench ? expenseRatio(bench.ticker, portfolio.funds) : undefined);
const share = (n: number) => pct(n, 1);

const columns = <D extends Diff<unknown>>(label: string, name: (d: D) => string): Column<D>[] => [
  { id: "name", label, kind: "text", get: name },
  { id: "mine", label: "You", kind: "number", get: (d) => d.mine },
  { id: "theirs", label: "The fund", kind: "number", get: (d) => d.theirs },
  { id: "diff", label: "Points", kind: "number", get: (d) => d.diff },
];
const bySector = new TableSort(columns("Sector", (d: Diff<Sector>) => SECTOR_LABELS[d.key]));
const byClass = new TableSort(columns("Class", (d: Diff<AssetClass>) => CLASS_LABELS[d.key]));
const byCompany = new TableSort<CompanyDiff>(columns("Company", (d: CompanyDiff) => d.ticker ?? d.name));
</script>

{#snippet numbers(d: Diff<unknown>)}
  <td class="py-2 pr-3 text-right tabular-nums">{share(d.mine)}</td>
  <td class="py-2 pr-3 text-right tabular-nums text-muted">{share(d.theirs)}</td>
  <td class="py-2 text-right font-medium tabular-nums">{points(d.diff)}</td>
{/snippet}

{#snippet head(sort: AnySort, bars: boolean)}
  <thead class="text-left text-muted">
    <tr>
      <SortHead {sort} id="name" />
      {#if bars}<th scope="col" class="hidden w-1/3 font-medium sm:table-cell"><span class="sr-only">Bar</span></th>{/if}
      <SortHead {sort} id="mine" right class="pr-3" />
      <SortHead {sort} id="theirs" right class="pr-3">{bench?.ticker}</SortHead>
      <SortHead {sort} id="diff" right />
    </tr>
  </thead>
{/snippet}

{#if bench && fund && c}
  <section class="card mt-6" aria-labelledby="compare-title">
    <h2 id="compare-title" class="text-xl font-semibold">You vs. buying {bench.ticker} and holding</h2>
    <div class="mt-4 flex flex-wrap gap-2" role="group" aria-label="Compare with">
      {#each offered as b (b.ticker)}
        <button
          type="button"
          class="min-h-11 rounded-xl border px-4 text-left text-sm"
          class:border-pine={bench.ticker === b.ticker}
          class:bg-pine={bench.ticker === b.ticker}
          class:text-card={bench.ticker === b.ticker}
          class:border-line={bench.ticker !== b.ticker}
          aria-pressed={bench.ticker === b.ticker}
          onclick={() => (picked = b.ticker)}><span class="font-medium">{b.ticker}</span> · {b.label}</button
        >
      {/each}
    </div>

    <p class="mt-4">
      {#if c.moved < 0.02}
        By sector, your stocks are nearly the same as {bench.ticker}.
      {:else}
        To match {bench.ticker}, <strong class="font-semibold">{share(c.moved)}</strong> of your stock money would have to move to a different sector.
        {#if most && most.diff > 0.005}You hold the most extra in {SECTOR_LABELS[most.key]} ({points(most.diff)} points){/if}{#if least && least.diff < -0.005}{most && most.diff > 0.005 ? " and are" : "You're"} lightest in {SECTOR_LABELS[least.key]} ({points(least.diff)}){/if}.
      {/if}
    </p>

    <h3 class="mt-6 font-semibold">Sectors, as a share of stocks</h3>
    <SortBar sort={bySector} what="the sector comparison" />
<table class="mt-2 w-full text-sm">
      <caption class="sr-only">Your stocks by sector compared with {bench.ticker}</caption>
      {@render head(bySector, true)}
      <tbody>
        {#each bySector.apply(c.sectors) as d (d.key)}
          <tr class="border-t border-line">
            <th scope="row" class="py-2 pr-3 text-left font-normal">{SECTOR_LABELS[d.key]}</th>
            <td class="hidden py-2 pr-4 sm:table-cell" aria-hidden="true">
              <div class="relative h-4">
                <div class="absolute inset-y-[3px] left-0 rounded-r" class:bg-pine-600={d.key !== "unknown"} class:bg-line={d.key === "unknown"} style:width="{(d.mine / top) * 100}%"></div>
                <div class="absolute inset-y-0 w-[3px] -translate-x-1/2 bg-ink ring-2 ring-card" style:left="{(d.theirs / top) * 100}%"></div>
              </div>
            </td>
            {@render numbers(d)}
          </tr>
        {/each}
      </tbody>
    </table>
    <p class="hint mt-2 hidden sm:block" aria-hidden="true">Bar: you. Black mark: {bench.ticker}.</p>

    <div class="mt-6 grid gap-x-10 gap-y-6 lg:grid-cols-2">
      <div>
        <h3 class="font-semibold">Everything you own, as a share of assets</h3>
        <SortBar sort={byClass} what="the class comparison" />
<table class="mt-2 w-full text-sm">
          <caption class="sr-only">Your assets by class compared with {bench.ticker}</caption>
          {@render head(byClass, false)}
          <tbody>
            {#each byClass.apply(c.classes) as d (d.key)}
              <tr class="border-t border-line">
                <th scope="row" class="py-2 pr-3 text-left font-normal">{CLASS_LABELS[d.key]}</th>
                {@render numbers(d)}
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      {#if c.companies.length}
        <div>
          <h3 class="font-semibold">Biggest company differences, as a share of stocks</h3>
          <SortBar sort={byCompany} what="the company comparison" />
<table class="mt-2 w-full text-sm">
            <caption class="sr-only">Companies whose share differs most from {bench.ticker}</caption>
            {@render head(byCompany, false)}
            <tbody>
              {#each byCompany.apply(c.companies) as d (d.key)}
                <tr class="border-t border-line">
                  <th scope="row" class="py-2 pr-3 text-left font-normal wrap-anywhere" title={d.name}>{d.ticker ?? d.name}</th>
                  {@render numbers(d)}
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </div>

    <p class="hint mt-4">
      "Points" is your percentage minus {bench.ticker}'s. {bench.ticker}'s holdings are as of {date(fund.asOf)}{#if fee !== undefined}, and it charges {feePct(fee)} a year{/if}.
      {#if (fund.sectors.unknown ?? 0) > 0.02}
        Smaller foreign companies are the part that's not classified.
      {/if}
      This shows how you differ, not which will do better.
    </p>
  </section>
{/if}
