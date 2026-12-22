<script lang="ts">
// A connection's state as a label: refreshing, couldn't refresh, or out of date. Nothing when fresh.
import type { PlaidItem } from "../../core/portfolio/plaid";
import { isOutdated, refreshFailed } from "../../core/portfolio/refresh";
import { clock } from "../../lib/clock.svelte";
import { portfolio } from "../../lib/portfolio.svelte";
import RefreshIcon from "./RefreshIcon.svelte";

let { item }: { item: PlaidItem | undefined } = $props();
const warn = "bg-amber text-card font-semibold";
const tag = "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium";
</script>

{#if item && portfolio.refreshing.has(item.itemId)}
  <span class="{tag} bg-mint text-pine"><RefreshIcon spinning />Refreshing…</span>
{:else if item && !portfolio.starting && refreshFailed(item)}
  <span class="{tag} {warn}"><span aria-hidden="true">!</span>Couldn't refresh</span>
{:else if item && !portfolio.starting && isOutdated(item, clock.now)}
  <span class="{tag} {warn}"><span aria-hidden="true">!</span>Out of date</span>
{/if}
