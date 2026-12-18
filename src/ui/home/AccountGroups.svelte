<script lang="ts">
// Every account under an Assets or Liabilities dropdown, with its share of net worth.
// Investment accounts open to show their largest holdings.
import { type AccountSort, groupAccounts, hasHoldings, topHoldings } from "../../core/portfolio/groups";
import { staleness, TEMPLATES } from "../../core/portfolio/manual";
import { type Account, displayTicker, isLiability, TAX_LABELS, today } from "../../core/portfolio/types";
import { app } from "../../lib/app.svelte";
import { date as fmtDate, money, pct } from "../../lib/format";
import { portfolio } from "../../lib/portfolio.svelte";

let { onedit }: { onedit: (id: string) => void } = $props();

const LABELS = { assets: "Assets", liabilities: "Liabilities" };
const SORTS: { id: AccountSort; label: string }[] = [
  { id: "value", label: "Largest first" },
  { id: "name", label: "A to Z" },
];

let closed = $state<Record<string, boolean>>({});
let opened = $state<Record<string, boolean>>({});

const groups = $derived(groupAccounts(portfolio.summary, portfolio.accountSort).filter((g) => g.rows.length));

const minus = (s: string) => s.replace("-", "−");
const amount = (n: number, liability: boolean) => minus(money(liability && n ? -n : n));
const share = (x: number | undefined) => (x === undefined ? "–" : minus(pct(x, 1)));

const what = (a: Account) =>
  [
    a.institution,
    a.manual ? TEMPLATES[a.manual.template].label : isLiability(a) ? (a.type === "loan" ? "Loan" : "Credit card") : TAX_LABELS[a.taxBucket],
    `as of ${fmtDate(a.asOf)}`,
  ]
    .filter(Boolean)
    .join(" · ");

async function sortBy(s: AccountSort) {
  try {
    await portfolio.setAccountSort(s);
  } catch (e) {
    app.error = (e as Error).message;
  }
}
</script>

{#snippet chevron(open: boolean)}
  <svg
    class="size-4 flex-none text-muted transition-transform"
    class:rotate-90={open}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"><path d="m6 3 5 5-5 5" /></svg
  >
{/snippet}

{#snippet row(a: Account, value: number, part: number | undefined, liability: boolean)}
  {@const st = a.manual ? staleness(a.manual, today()) : null}
  <span class="min-w-0 flex-1">
    <span class="font-medium wrap-break-word">{a.name}</span>
    <span class="hint block">
      {what(a)}
      {#if a.excluded}· <span class="text-amber">left out of totals</span>{/if}
      {#if st?.stale}· <span class="text-amber">update due</span>{/if}
    </span>
  </span>
  <span class="flex-none text-right tabular-nums">
    <span class="block" class:text-muted={a.excluded}>{amount(value, liability)}</span>
    <span class="hint block">{share(part)}{#if part !== undefined}<span class="sr-only"> of net worth</span>{/if}</span>
  </span>
{/snippet}

<div class="mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
  <p class="hint">Percentages are shares of your net worth, {money(portfolio.summary.netWorth)}.</p>
  <div class="flex rounded-xl border border-line p-0.5" role="group" aria-label="Sort accounts">
    {#each SORTS as s (s.id)}
      <button
        type="button"
        class="min-h-10 rounded-lg px-3 text-sm font-medium"
        class:bg-pine={portfolio.accountSort === s.id}
        class:text-card={portfolio.accountSort === s.id}
        aria-pressed={portfolio.accountSort === s.id}
        onclick={() => sortBy(s.id)}>{s.label}</button
      >
    {/each}
  </div>
</div>

{#each groups as g (g.id)}
  {@const open = !closed[g.id]}
  {@const liability = g.id === "liabilities"}
  <div class="mt-4 rounded-xl border border-line">
    <h2 class="font-sans tracking-normal">
      <button
        type="button"
        class="flex min-h-14 w-full items-center gap-3 rounded-xl bg-paper px-3 py-2.5 text-left hover:bg-mint sm:px-4"
        aria-expanded={open}
        aria-controls="group-{g.id}"
        onclick={() => (closed[g.id] = open)}
      >
        {@render chevron(open)}
        <span class="min-w-0 flex-1 text-lg font-semibold">{LABELS[g.id]} <span class="text-sm font-normal text-muted">{g.rows.length}<span class="sr-only"> accounts</span></span></span>
        <span class="flex-none text-right tabular-nums">
          <span class="block font-semibold">{amount(g.total, liability)}</span>
          <span class="hint block font-normal">{share(g.share)}{#if g.share !== undefined}<span class="sr-only"> of net worth</span>{/if}</span>
        </span>
      </button>
    </h2>
    <ul id="group-{g.id}" class="divide-y divide-line px-3 sm:px-4" hidden={!open}>
      {#each g.rows as r (r.account.id)}
        {@const a = r.account}
        <li>
          {#if hasHoldings(a)}
            {@const isOpen = !!opened[a.id]}
            <button
              type="button"
              class="flex min-h-14 w-full items-center gap-3 py-2.5 text-left hover:bg-paper"
              aria-expanded={isOpen}
              aria-controls="account-{a.id}"
              onclick={() => (opened[a.id] = !isOpen)}
            >
              {@render chevron(isOpen)}
              {@render row(a, r.amount, r.share, liability)}
            </button>
            <div id="account-{a.id}" class="pb-3 pl-7" hidden={!isOpen}>
              {#if isOpen}
                {@const t = topHoldings(a, portfolio.rules)}
                <table class="w-full text-sm">
                  <caption class="pb-1 text-left text-muted">
                    {t.more ? `Top ${t.top.length} of ${t.top.length + t.more} holdings` : "Holdings"}, by share of this account
                  </caption>
                  <thead class="sr-only">
                    <tr><th scope="col">Holding</th><th scope="col">Value</th><th scope="col">Share of account</th></tr>
                  </thead>
                  <tbody>
                    {#each t.top as h (h.key)}
                      {@const shown = displayTicker(h.ticker)}
                      <tr class="border-t border-line">
                        <th scope="row" class="py-2 pr-3 text-left font-normal wrap-anywhere">
                          <span class="font-medium">{shown ?? h.name ?? "Unnamed holding"}</span>
                          {#if shown && h.name && !h.ticker?.startsWith("TSP:") && h.name !== shown}<span class="block text-muted">{h.name}</span>{/if}
                        </th>
                        <td class="py-2 pr-3 text-right align-top tabular-nums text-muted">{minus(money(h.value))}</td>
                        <td class="w-16 py-2 text-right align-top font-medium tabular-nums">{minus(pct(h.share, 1))}</td>
                      </tr>
                    {/each}
                    {#if t.more}
                      <tr class="border-t border-line text-muted">
                        <th scope="row" class="py-2 pr-3 text-left font-normal">{t.more} more</th>
                        <td class="py-2 pr-3 text-right tabular-nums">{minus(money(t.moreValue))}</td>
                        <td class="w-16 py-2 text-right tabular-nums">{minus(pct(t.moreShare, 1))}</td>
                      </tr>
                    {/if}
                  </tbody>
                </table>
                <button type="button" class="btn-link text-sm" onclick={() => onedit(a.id)}>Edit account <span class="sr-only">{a.name}</span></button>
              {/if}
            </div>
          {:else}
            <button type="button" class="flex min-h-14 w-full items-center gap-3 py-2.5 pl-7 text-left hover:bg-paper" onclick={() => onedit(a.id)}>
              {@render row(a, r.amount, r.share, liability)}
            </button>
          {/if}
        </li>
      {/each}
    </ul>
  </div>
{/each}
