<script lang="ts">
// Sectors: your stocks, direct and inside your funds, by market sector and by company.
// One bar color for every sector (a ranked list reads by length and label, and 11 sectors are
// more than a color palette can keep apart); "Not classified" is gray.
import { SECTOR_LABELS, SECTORS, type Sector } from "../../core/lookthrough/sectors";
import { date, money, money0, pct } from "../../lib/format";
import { portfolio } from "../../lib/portfolio.svelte";
import Compare from "./Compare.svelte";

const look = $derived(portfolio.look);
const rows = $derived(
  SECTORS.filter((s) => look.bySector[s] > 0.5)
    .map((s) => ({ s, v: look.bySector[s] }))
    .sort((a, b) => (a.s === "unknown" ? 1 : b.s === "unknown" ? -1 : b.v - a.v)),
);
const max = $derived(Math.max(1, ...rows.map((r) => r.v)));
const missing = $derived(Object.entries(look.missing).sort((a, b) => b[1] - a[1]));
const via = (funds: Record<string, number>, direct: number) => {
  const parts = Object.entries(funds)
    .sort((a, b) => b[1] - a[1])
    .map(([t, v]) => `${t} ${money0(v)}`);
  if (direct > 0.5) parts.unshift(`Directly ${money0(direct)}`);
  return parts.join(" · ");
};
const label = (s: Sector) => SECTOR_LABELS[s];
</script>

<section class="card" aria-labelledby="sectors-title">
  <h1 id="sectors-title" class="text-2xl font-semibold">Stocks by sector</h1>
  {#if !portfolio.funds}
    <p class="hint mt-2">
      Fund look-through data isn't on this site yet, so stocks inside funds can't be split by sector. (Locally: run
      <code>bun pipeline/funds/build.ts</code> with your fund tickers.)
    </p>
  {:else if look.stocks <= 0}
    <p class="hint mt-2">No stocks or stock funds yet.</p>
  {:else}
    <p class="hint mt-1">
      {money0(look.stocks)} in stocks, counting the ones inside your funds and TSP. Funds are split by what they reported to the SEC
      {#if look.oldestReport}(holdings as of {date(look.oldestReport)} or later){/if}.
    </p>
    <table class="mt-5 w-full text-sm">
      <caption class="sr-only">Stocks by sector, largest first</caption>
      <thead class="text-left text-muted">
        <tr>
          <th scope="col" class="pb-1.5 font-medium">Sector</th>
          <th scope="col" class="w-2/5 pb-1.5 font-medium"><span class="sr-only">Bar</span></th>
          <th scope="col" class="pb-1.5 text-right font-medium">Amount</th>
          <th scope="col" class="pb-1.5 text-right font-medium">Share</th>
        </tr>
      </thead>
      <tbody>
        {#each rows as r (r.s)}
          <tr class="border-t border-line" title="{label(r.s)}: {money(r.v)} ({pct(r.v, look.stocks)} of your stocks)">
            <th scope="row" class="py-2 pr-3 text-left font-normal">{label(r.s)}</th>
            <td class="py-2 pr-3" aria-hidden="true">
              <div class="h-2.5 rounded-r" class:bg-pine-600={r.s !== "unknown"} class:bg-line={r.s === "unknown"} style:width="{(r.v / max) * 100}%"></div>
            </td>
            <td class="py-2 pr-3 text-right tabular-nums">{money0(r.v)}</td>
            <td class="py-2 text-right tabular-nums">{pct(r.v, look.stocks)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
    <ul class="hint mt-4 flex flex-col gap-1">
      {#if missing.length}
        <li>
          Not looked through yet, so counted as Not classified: {missing.map(([t, v]) => `${t} (${money0(v)})`).join(", ")}.
        </li>
      {/if}
      {#if look.privateValue > 0.5}
        <li>Private company stock ({money0(look.privateValue)}) isn't included.</li>
      {/if}
      <li>Sectors come from each company's SEC industry code, with some large and foreign companies set by hand, so they can differ a little from fund fact sheets.</li>
    </ul>
  {/if}
</section>

{#if portfolio.funds && look.stocks > 0}
  <Compare />
{/if}

{#if portfolio.funds && look.companies.length}
  <section class="card mt-6" aria-labelledby="companies-title">
    <h2 id="companies-title" class="text-xl font-semibold">Largest companies you own</h2>
    <p class="hint mt-1">Directly and through your funds. Each fund counts its largest 100 positions, so small amounts are left out.</p>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (lets keyboard users scroll a wide table) -->
    <div class="table-wrap mt-4" role="region" aria-labelledby="companies-title" tabindex="0">
      <table class="holdings w-full text-sm">
        <thead>
          <tr class="text-left text-muted">
            <th scope="col" class="py-2 pr-3 font-medium">Company</th>
            <th scope="col" class="py-2 pr-3 font-medium">Sector and industry</th>
            <th scope="col" class="py-2 pr-3 text-right font-medium">Amount</th>
            <th scope="col" class="py-2 pr-3 text-right font-medium">Share</th>
            <th scope="col" class="py-2 font-medium">Held through</th>
          </tr>
        </thead>
        <tbody>
          {#each look.companies as c (c.key)}
            <tr class="border-t border-line">
              <th scope="row" class="py-2.5 pr-3 text-left font-normal">
                <span class="font-medium">{c.ticker ?? c.name}</span>
                {#if c.ticker}<span class="block text-muted">{c.name}</span>{/if}
              </th>
              <td class="py-2.5 pr-3" data-label="Sector">
                {label(c.sector)}
                {#if c.industry}<span class="block text-muted">{c.industry}</span>{/if}
              </td>
              <td class="py-2.5 pr-3 text-right tabular-nums" data-label="Amount">{money0(c.value)}</td>
              <td class="py-2.5 pr-3 text-right tabular-nums text-muted" data-label="Share">{pct(c.value, look.stocks)}</td>
              <td class="py-2.5 text-muted" data-label="Held through">{via(c.funds, c.direct)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </section>
{/if}
