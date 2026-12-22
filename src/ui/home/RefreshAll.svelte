<script lang="ts">
// Refresh every linked connection and all prices, and say what happened.
import { refreshState } from "../../core/portfolio/refresh";
import { app } from "../../lib/app.svelte";
import { clock } from "../../lib/clock.svelte";
import { portfolio } from "../../lib/portfolio.svelte";
import RefreshIcon from "./RefreshIcon.svelte";

let { class: cls = "btn-secondary" }: { class?: string } = $props();
const items = $derived(portfolio.plaid?.items ?? []);
const wait = $derived(items.every((i) => refreshState(i, clock.now).kind === "wait"));

async function refresh() {
  app.notice = "";
  try {
    app.notice = await portfolio.refresh();
  } catch (e) {
    app.error = (e as Error).message;
  }
}
</script>

{#if items.length}
  <button type="button" class={cls} disabled={portfolio.syncing || wait} title={wait ? "Refreshed less than a minute ago" : undefined} onclick={refresh}>
    <RefreshIcon spinning={portfolio.syncing} />
    {portfolio.syncing ? "Refreshing…" : "Refresh all"}
  </button>
{/if}
