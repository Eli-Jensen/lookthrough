<script lang="ts">
// Every account under an Assets or Liabilities dropdown, with its share of net worth.
// Investment accounts open to show their largest holdings.
import { untrack } from "svelte";
import { ACCOUNT_COLUMNS, DEFAULT_ACCOUNT_SORTS, type GroupRow, groupAccounts, hasHoldings } from "../../core/portfolio/groups";
import { staleness } from "../../core/portfolio/manual";
import { needsRefresh, refreshState } from "../../core/portfolio/refresh";
import { type Account, today } from "../../core/portfolio/types";
import { app } from "../../lib/app.svelte";
import { clock } from "../../lib/clock.svelte";
import { ago, date as fmtDate, money, pct } from "../../lib/format";
import { portfolio } from "../../lib/portfolio.svelte";
import { TableSort } from "../../lib/table.svelte";
import FreshTag from "./FreshTag.svelte";
import RefreshIcon from "./RefreshIcon.svelte";
import SortBar from "./SortBar.svelte";
import TopHoldings from "./TopHoldings.svelte";

let { onedit }: { onedit: (id: string) => void } = $props();

const LABELS = { assets: "Assets", liabilities: "Liabilities" };
let closed = $state<Record<string, boolean>>({});
let opened = $state<Record<string, boolean>>({});

let text = $state("");
let hideEmpty = $state(false);

const sort = new TableSort(ACCOUNT_COLUMNS, DEFAULT_ACCOUNT_SORTS);
sort.keys = portfolio.accountSorts;
// Remember a new order (in the vault, so it follows you).
$effect(() => {
  const keys = sort.keys;
  untrack(() => {
    if (keys === portfolio.accountSorts || JSON.stringify(keys) === JSON.stringify(portfolio.accountSorts)) return;
    portfolio.setAccountSorts([...keys]).catch((e: Error) => {
      app.error = e.message;
    });
  });
});

/** Its numbers are old: a linked account needing a refresh, or one kept by hand that's due. */
const isOld = (a: Account) => {
  const it = portfolio.itemOf(a);
  if (it) return needsRefresh(it, clock.now);
  return !!a.manual && staleness(a.manual, today()).stale;
};

const matches = (r: GroupRow) => {
  if (hideEmpty && Math.abs(r.amount) < 0.005) return false;
  const q = text.trim().toLowerCase();
  return !q || [r.account.name, r.account.institution, r.kind].some((x) => x.toLowerCase().includes(q));
};
// When some are hidden, each group's total is for the ones shown.
const groups = $derived(
  groupAccounts(portfolio.summary, sort.keys, (a) => portfolio.updatedAt(a), isOld).flatMap((g) => {
    const rows = g.rows.filter(matches);
    if (!rows.length) return [];
    if (rows.length === g.rows.length) return [{ ...g, rows, of: 0 }];
    const total = rows.reduce((t, r) => t + (r.account.excluded ? 0 : r.amount), 0);
    const nw = portfolio.summary.netWorth;
    return [{ ...g, rows, of: g.rows.length, total, share: nw > 0 ? (g.id === "assets" ? total : -total) / nw : undefined }];
  }),
);

const perItem = $derived.by(() => {
  const n = new Map<string, number>();
  for (const a of portfolio.stored) if (a.plaid) n.set(a.plaid.itemId, (n.get(a.plaid.itemId) ?? 0) + 1);
  return n;
});

const minus = (s: string) => s.replace("-", "−");
const amount = (n: number, liability: boolean) => minus(money(liability && n ? -n : n));
const share = (x: number | undefined) => (x === undefined ? "–" : minus(pct(x, 1)));

const what = (r: GroupRow) => [r.account.institution, r.kind].filter(Boolean).join(" · ");

/** When this account's numbers are from. Linked: when Plaid last heard from the institution. */
function updated(a: Account): string {
  const it = portfolio.itemOf(a);
  if (it?.dataAsOf) return `Updated ${ago(it.dataAsOf, clock.now)} · checked ${ago(it.lastSync, clock.now)}`;
  if (it) return `Checked ${ago(it.lastSync, clock.now)}`;
  return `${a.source === "csv" ? "From a file," : "Entered"} ${fmtDate(a.asOf)}`;
}

async function refresh(itemId: string) {
  app.notice = "";
  try {
    app.notice = await portfolio.refresh([itemId]);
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

{#snippet row(r: GroupRow, liability: boolean)}
  {@const a = r.account}
  <span class="min-w-0 flex-1">
    <span class="font-medium wrap-break-word">{a.name}</span>
    <span class="hint block">
      {what(r)}
      {#if a.excluded}· <span class="text-amber">left out of totals</span>{/if}
    </span>
    <span class="hint block">
      <span class={r.old ? "font-medium text-amber" : ""}>{updated(a)}</span>
      {#if a.plaid}<FreshTag item={portfolio.itemOf(a)} />{:else if r.old}
        <span class="inline-flex items-center gap-1 rounded-full bg-amber px-2 py-0.5 text-xs font-semibold text-card"><span aria-hidden="true">!</span>Update due</span>
      {/if}
    </span>
  </span>
  <span class="flex-none text-right tabular-nums">
    <span class="block" class:text-muted={a.excluded || portfolio.refreshing.has(a.plaid?.itemId ?? "")}>{amount(r.amount, liability)}</span>
    <span class="hint block">{share(r.share)}{#if r.share !== undefined}<span class="sr-only"> of net worth</span>{/if}</span>
  </span>
{/snippet}

{#snippet refresher(a: Account)}
  {@const it = portfolio.itemOf(a)}
  {#if it}
    {@const wait = refreshState(it, clock.now).kind === "wait"}
    {@const others = (perItem.get(it.itemId) ?? 1) - 1}
    <button
      type="button"
      class="inline-flex size-10 flex-none items-center justify-center rounded-lg text-muted hover:bg-paper hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
      disabled={portfolio.syncing || wait}
      title={wait ? "Refreshed less than a minute ago" : `Refresh ${it.institution}${others ? ` (this account and ${others} more there)` : ""}`}
      onclick={() => refresh(it.itemId)}
    >
      <RefreshIcon spinning={portfolio.refreshing.has(it.itemId)} />
      <span class="sr-only">Refresh {a.name}{others ? ` and ${others} more at ${it.institution}` : ""}</span>
    </button>
  {:else if portfolio.plaid?.items.length}
    <span class="size-10 flex-none"></span>
  {/if}
{/snippet}

<div class="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
  <input class="input min-h-10 w-full text-sm sm:w-56" type="search" aria-label="Filter accounts" placeholder="Account, institution or type" bind:value={text} />
  <label class="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
    <input type="checkbox" class="size-4 accent-pine" bind:checked={hideEmpty} /> Hide accounts at $0
  </label>
</div>
<SortBar {sort} always what="accounts" />
<p class="hint">Percentages are shares of your net worth, {money(portfolio.summary.netWorth)}. Accounts that are out of date come first, oldest at the top.</p>

{#if !groups.length}<p class="mt-4 text-muted">No accounts match.</p>{/if}
{#each groups as g (g.id)}
  {@const open = !closed[g.id]}
  {@const liability = g.id === "liabilities"}
  {@const old = g.rows.filter((r) => r.old).length}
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
        <span class="min-w-0 flex-1 text-lg font-semibold">{LABELS[g.id]} <span class="text-sm font-normal text-muted">{g.rows.length}{g.of ? ` of ${g.of}` : ""}<span class="sr-only"> accounts</span></span>
          {#if old}<span class="ml-1 inline-block rounded-full bg-amber px-2 py-0.5 align-middle text-xs font-semibold text-card">{old} out of date</span>{/if}</span>
        <span class="flex-none text-right tabular-nums">
          <span class="block font-semibold">{amount(g.total, liability)}</span>
          <span class="hint block font-normal">{share(g.share)}{#if g.share !== undefined}<span class="sr-only"> of net worth</span>{/if}</span>
        </span>
      </button>
    </h2>
    <ul id="group-{g.id}" class="divide-y divide-line px-3 sm:px-4" hidden={!open}>
      {#each g.rows as r (r.account.id)}
        {@const a = r.account}
        <li class={r.old ? "-mx-3 bg-amber-bg px-3 shadow-[inset_4px_0_0_var(--color-amber)] sm:-mx-4 sm:px-4" : ""}>
          {#if hasHoldings(a)}
            {@const isOpen = !!opened[a.id]}
            <div class="flex items-center gap-1">
            <button
              type="button"
              class="flex min-h-14 min-w-0 flex-1 items-center gap-3 py-2.5 text-left hover:bg-paper"
              aria-expanded={isOpen}
              aria-controls="account-{a.id}"
              onclick={() => (opened[a.id] = !isOpen)}
            >
              {@render chevron(isOpen)}
              {@render row(r, liability)}
            </button>
            {@render refresher(a)}
            </div>
            <div id="account-{a.id}" class="pb-3 pl-7" hidden={!isOpen}>
              {#if isOpen}
                <TopHoldings account={a} />
                <button type="button" class="btn-link text-sm" onclick={() => onedit(a.id)}>Edit account <span class="sr-only">{a.name}</span></button>
              {/if}
            </div>
          {:else}
            <div class="flex items-center gap-1">
              <button type="button" class="flex min-h-14 min-w-0 flex-1 items-center gap-3 py-2.5 pl-7 text-left hover:bg-paper" onclick={() => onedit(a.id)}>
                {@render row(r, liability)}
              </button>
              {@render refresher(a)}
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  </div>
{/each}
