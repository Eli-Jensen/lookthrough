<script lang="ts">
// The holdings inside one account: the largest five, or all of them.
import { type TopHolding, topHoldings } from "../../core/portfolio/groups";
import { type Account, displayTicker } from "../../core/portfolio/types";
import { money, pct } from "../../lib/format";
import { portfolio } from "../../lib/portfolio.svelte";
import { TableSort } from "../../lib/table.svelte";
import SortBar from "./SortBar.svelte";
import SortHead from "./SortHead.svelte";

let { account }: { account: Account } = $props();
let all = $state(false);
const t = $derived(topHoldings(account, portfolio.rules, all ? Number.POSITIVE_INFINITY : 5));
const minus = (s: string) => s.replace("-", "−");

const sort = new TableSort<TopHolding>(
  [
    { id: "name", label: "Holding", kind: "text", get: (h) => displayTicker(h.ticker) ?? h.name },
    { id: "value", label: "Value", kind: "number", get: (h) => h.value },
    { id: "share", label: "Share", kind: "number", get: (h) => h.share },
  ],
  [{ id: "value", dir: "desc" }],
);
</script>

<SortBar {sort} what="holdings in {account.name}" />
<table class="w-full text-sm">
  <caption class="pb-1 text-left text-muted">
    {t.more ? `Top ${t.top.length} of ${t.top.length + t.more} holdings` : "Holdings"}, by share of this account
  </caption>
  <thead class="text-left text-muted">
    <tr>
      <SortHead {sort} id="name" class="pr-3" />
      <SortHead {sort} id="value" right class="pr-3" />
      <SortHead {sort} id="share" right />
    </tr>
  </thead>
  <tbody>
    {#each sort.apply(t.top) as h (h.key)}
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
{#if t.more || all}
  <button type="button" class="btn-link mr-4 text-sm" onclick={() => (all = !all)}>{all ? "Show the top 5" : `Show all ${t.top.length + t.more}`}</button>
{/if}
