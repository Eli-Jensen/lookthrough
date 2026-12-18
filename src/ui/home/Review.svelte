<script lang="ts">
import type { HoldingRow, ReviewItem } from "../../core/portfolio/summary";
import { app } from "../../lib/app.svelte";
import { money } from "../../lib/format";
import { portfolio } from "../../lib/portfolio.svelte";
import AccountDialog from "./AccountDialog.svelte";
import ClassifyDialog from "./ClassifyDialog.svelte";

const items = $derived(portfolio.summary.review);
let holding = $state<HoldingRow | null>(null);
let accountId = $state<string | null>(null);

const TITLES: Record<ReviewItem["reason"], string> = {
  unclassified: "Not classified",
  unpriced: "No price",
  stale: "Out of date",
  "no-holdings": "Missing holdings",
};

function act(r: ReviewItem) {
  if (r.reason === "unclassified") holding = portfolio.summary.holdings.find((h) => h.key === r.key) ?? null;
  else if (r.reason === "no-holdings") location.hash = "#/accounts";
  else accountId = r.accountId;
}
const actionLabel = (r: ReviewItem) =>
  r.reason === "unclassified" ? "Classify" : r.reason === "no-holdings" ? "Go to Plaid connections" : "Update";
</script>

<section class="card" aria-labelledby="review-title">
  <h1 id="review-title" class="text-2xl font-semibold">Needs review</h1>
  {#if !items.length}
    <p class="mt-3 text-muted">Nothing to review. Every holding is classified and priced, and manual accounts are up to date.</p>
  {:else}
    <p class="hint mt-1">Things that make your totals less accurate until you look at them.</p>
    <ul class="mt-4 divide-y divide-line">
      {#each items as r, i (i)}
        <li class="flex flex-wrap items-center justify-between gap-3 py-3">
          <div>
            <p class="text-xs font-semibold tracking-wide text-amber uppercase">{TITLES[r.reason]}</p>
            <p class="font-medium">{r.label}{r.value !== undefined ? ` · ${money(r.value)}` : ""}</p>
            {#if r.detail}<p class="hint">{r.detail}</p>{/if}
          </div>
          <button type="button" class="btn-secondary min-h-10 px-3 text-sm" onclick={() => act(r)}>{actionLabel(r)}</button>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<ClassifyDialog bind:holding />
<AccountDialog bind:accountId onmessage={(m) => (app.notice = m)} />
