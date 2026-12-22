<script lang="ts">
// Above every page: numbers are being refreshed, or some are out of date. Nothing when all's well.
import { isOutdated, refreshFailed } from "../../core/portfolio/refresh";
import { clock } from "../../lib/clock.svelte";
import { ago, listed } from "../../lib/format";
import { portfolio } from "../../lib/portfolio.svelte";
import RefreshAll from "./RefreshAll.svelte";
import RefreshIcon from "./RefreshIcon.svelte";

const items = $derived(portfolio.plaid?.items ?? []);
const busy = $derived(items.filter((i) => portfolio.refreshing.has(i.itemId)));
const failed = $derived(items.filter(refreshFailed));
const old = $derived(items.filter((i) => !refreshFailed(i) && isOutdated(i, clock.now)));
const name = (i: { institution: string }) => i.institution || "a connection";
</script>

<div aria-live="polite">
  {#if busy.length}
    <div class="mb-4 overflow-hidden rounded-xl border border-pine bg-mint text-pine">
      <p class="flex items-center gap-3 px-4 py-3">
        <RefreshIcon spinning />
        <span><strong class="font-semibold">Refreshing {busy.length > 3 ? `${busy.length} connections` : listed(busy.map(name))}…</strong> These are your saved numbers until it's done.</span>
      </p>
      <div class="h-1 bg-line" aria-hidden="true"><div class="sweep h-full w-1/3 bg-pine"></div></div>
    </div>
  {:else if !portfolio.starting && (failed.length || old.length)}
    <div class="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-amber bg-amber-bg px-4 py-3 text-amber">
      <div>
        <p class="font-semibold">Some numbers are out of date</p>
        <ul class="text-sm">
          {#each failed as i (i.itemId)}
            <li>{name(i)}: couldn't refresh, numbers from {ago(i.dataAsOf ?? i.lastSync, clock.now)}. {i.error!.message}</li>
          {/each}
          {#each old as i (i.itemId)}
            <li>{name(i)}: numbers from {ago(i.dataAsOf ?? i.lastSync, clock.now)}.</li>
          {/each}
        </ul>
      </div>
      <div class="flex flex-wrap items-center gap-3">
        <a class="text-sm underline" href="#/accounts">See accounts</a>
        <RefreshAll class="btn-secondary min-h-10 px-3 text-sm" />
      </div>
    </div>
  {/if}
</div>

<style>
.sweep {
  animation: sweep 1.4s ease-in-out infinite;
}
@keyframes sweep {
  from {
    transform: translateX(-100%);
  }
  to {
    transform: translateX(300%);
  }
}
@media (prefers-reduced-motion: reduce) {
  .sweep {
    animation: none;
    width: 100%;
  }
}
</style>
