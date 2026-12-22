<script lang="ts">
// Sectors: your stocks, direct and inside your funds, by market sector and by company.
// One bar color for every sector (a ranked list reads by length and label, and 11 sectors are
// more than a color palette can keep apart); "Not classified" is gray.

import type { CompanyRow } from "../../core/lookthrough/exposure";
import { SECTOR_LABELS, SECTORS, type Sector } from "../../core/lookthrough/sectors";
import { date, money, money0, pct } from "../../lib/format";
import { portfolio } from "../../lib/portfolio.svelte";
import { TableSort } from "../../lib/table.svelte";
import Compare from "./Compare.svelte";
import FilterBar from "./FilterBar.svelte";
import SortBar from "./SortBar.svelte";
import SortHead from "./SortHead.svelte";

// Follows the filter; lists every company, so sorting and searching cover all of them.
const look = $derived(portfolio.shownLook);
const label = (s: Sector) => SECTOR_LABELS[s];
// "Not classified" has no amount to rank by, so it always comes last.
const ranked = (r: { s: Sector; v: number }) => (r.s === "unknown" ? undefined : r.v);
const sort = new TableSort<{ s: Sector; v: number }>(
  [
    { id: "sector", label: "Sector", kind: "text", get: (r) => (r.s === "unknown" ? undefined : label(r.s)) },
    { id: "value", label: "Amount", kind: "number", get: ranked },
    { id: "share", label: "Share", kind: "number", get: ranked },
  ],
  [{ id: "value", dir: "desc" }],
);
const companySort = new TableSort<CompanyRow>(
  [
    { id: "name", label: "Company", kind: "text", get: (c) => c.ticker ?? c.name },
    { id: "sector", label: "Sector", kind: "text", get: (c) => label(c.sector) },
    { id: "industry", label: "Industry", kind: "text", get: (c) => c.industry },
    { id: "value", label: "Amount", kind: "number", get: (c) => c.value },
    { id: "share", label: "Share", kind: "number", get: (c) => c.value },
    { id: "via", label: "Held through", kind: "number", get: (c) => Object.keys(c.funds).length + (c.direct > 0.5 ? 1 : 0) },
  ],
  [{ id: "value", dir: "desc" }],
);
const rows = $derived(sort.apply(SECTORS.filter((s) => look.bySector[s] > 0.5).map((s) => ({ s, v: look.bySector[s] }))));
const max = $derived(Math.max(1, ...rows.map((r) => r.v)));
const missing = $derived(Object.entries(look.missing).sort((a, b) => b[1] - a[1]));
const via = (funds: Record<string, number>, direct: number) => {
  const parts = Object.entries(funds)
    .sort((a, b) => b[1] - a[1])
    .map(([t, v]) => `${t} ${money0(v)}`);
  if (direct > 0.5) parts.unshift(`Directly ${money0(direct)}`);
  return parts.join(" · ");
};

// Choosing sectors narrows the company list below.
let picked = $state<Sector[]>([]);
const active = $derived(picked.filter((s) => look.bySector[s] > 0.5));
const pick = (s: Sector) => {
  picked = active.includes(s) ? active.filter((x) => x !== s) : [...active, s];
  limit = PAGE;
};
let text = $state("");
const PAGE = 25;
let limit = $state(PAGE);
const matching = $derived.by(() => {
  const q = text.trim().toLowerCase();
  return look.companies.filter(
    (c) =>
      c.value >= 0.5 &&
      (!active.length || active.includes(c.sector)) &&
      (!q || [c.ticker, c.name, c.industry].some((x) => x?.toLowerCase().includes(q))),
  );
});
const companies = $derived(companySort.apply(matching));
</script>

<div class="mb-4"><FilterBar /></div>
<section class="card" aria-labelledby="sectors-title">
  <h1 id="sectors-title" class="text-2xl font-semibold">Stocks by sector</h1>
  {#if !portfolio.funds}
    <p class="hint mt-2">
      Fund look-through data isn't on this site yet, so stocks inside funds can't be split by sector. (Locally: run
      <code>bun pipeline/funds/build.ts</code> with your fund tickers.)
    </p>
  {:else if look.stocks <= 0}
    <p class="hint mt-2">{portfolio.filtering ? "No stocks match the filter." : "No stocks or stock funds yet."}</p>
  {:else}
    <p class="hint mt-1">
      {money0(look.stocks)} in stocks, counting the ones inside your funds and TSP. Funds are split by what they reported to the SEC
      {#if look.oldestReport}(holdings as of {date(look.oldestReport)} or later){/if}.
    </p>
    <div class="mt-4"><SortBar {sort} what="sectors" /></div>
    <table class="mt-1 w-full text-sm">
      <caption class="sr-only">Stocks by sector</caption>
      <thead class="text-left text-muted">
        <tr>
          <SortHead {sort} id="sector" />
          <th scope="col" class="w-2/5 pb-1.5 font-medium"><span class="sr-only">Bar</span></th>
          <SortHead {sort} id="value" right class="pr-3" />
          <SortHead {sort} id="share" right />
        </tr>
      </thead>
      <tbody>
        {#each rows as r (r.s)}
          <tr class={["border-t border-line", active.includes(r.s) && "bg-mint"]} title="{label(r.s)}: {money(r.v)} ({pct(r.v, look.stocks)} of your stocks)">
            <th scope="row" class="py-1 pr-3 text-left font-normal">
              <button type="button" class="min-h-7 text-left hover:underline" aria-pressed={active.includes(r.s)} onclick={() => pick(r.s)}>{label(r.s)}</button>
            </th>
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
      <li>Choose a sector to list only its companies below.</li>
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
    <h2 id="companies-title" class="text-xl font-semibold">Companies you own</h2>
    <p class="hint mt-1">Directly and through your funds. Each fund counts its largest 100 positions, so small amounts are left out.</p>
    <div class="mt-3 flex flex-wrap items-center gap-2 text-sm">
      <input class="input min-h-10 w-full text-sm sm:w-64" type="search" aria-label="Filter companies" placeholder="Company, ticker or industry" bind:value={text} oninput={() => (limit = PAGE)} />
      {#each active as s (s)}
        <button type="button" class="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-mint px-3 text-pine hover:bg-line" onclick={() => pick(s)}>
          <span class="sr-only">Remove filter: </span>{label(s)}<span aria-hidden="true">×</span>
        </button>
      {/each}
    </div>
    <SortBar sort={companySort} always what="companies" />
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (lets keyboard users scroll a wide table) -->
    <div class="table-wrap mt-2" role="region" aria-labelledby="companies-title" tabindex="0">
      <table class="holdings w-full text-sm">
        <thead>
          <tr class="text-left text-muted">
            <SortHead sort={companySort} id="name" class="pr-3" />
            <SortHead sort={companySort} id="sector" class="pr-3" />
            <SortHead sort={companySort} id="industry" class="pr-3" />
            <SortHead sort={companySort} id="value" right class="pr-3" />
            <SortHead sort={companySort} id="share" right class="pr-3" />
            <SortHead sort={companySort} id="via" />
          </tr>
        </thead>
        <tbody>
          {#each companies.slice(0, limit) as c (c.key)}
            <tr class="border-t border-line">
              <th scope="row" class="py-2.5 pr-3 text-left font-normal">
                <span class="font-medium">{c.ticker ?? c.name}</span>
                {#if c.ticker}<span class="block text-muted">{c.name}</span>{/if}
              </th>
              <td class="py-2.5 pr-3" data-label="Sector">{label(c.sector)}</td>
              <td class="py-2.5 pr-3 text-muted" data-label="Industry">{c.industry ?? "–"}</td>
              <td class="py-2.5 pr-3 text-right tabular-nums" data-label="Amount">{money0(c.value)}</td>
              <td class="py-2.5 pr-3 text-right tabular-nums text-muted" data-label="Share">{pct(c.value, look.stocks)}</td>
              <td class="py-2.5 text-muted" data-label="Held through">{via(c.funds, c.direct)}</td>
            </tr>
          {:else}
            <tr><td colspan="6" class="py-6 text-center text-muted">No companies match.</td></tr>
          {/each}
        </tbody>
      </table>
    </div>
    <p class="mt-3 flex flex-wrap items-center gap-x-4 text-sm text-muted">
      {Math.min(limit, companies.length)} of {companies.length} shown
      {#if companies.length > limit}<button type="button" class="btn-link text-sm" onclick={() => (limit += 50)}>Show 50 more</button>{/if}
    </p>
  </section>
{/if}
