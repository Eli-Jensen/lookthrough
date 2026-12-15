<script lang="ts">
// Thin segmented bar + a list carrying each class's name, amount and share.
// Styles are set through CSSOM (style: directives), which our CSP allows; style attributes aren't.
import { ASSET_CLASSES, type AssetClass, CLASS_LABELS } from "../../core/portfolio/types";
import { money, pct } from "../../lib/format";
import { CLASS_COLORS } from "./classes";

let { byClass, total }: { byClass: Record<AssetClass, number>; total: number } = $props();

const parts = $derived(ASSET_CLASSES.filter((c) => byClass[c] > 0.005).map((c) => ({ c, v: byClass[c] })));
let hover = $state<AssetClass | null>(null);
</script>

{#if total > 0}
  <div class="flex h-3 w-full gap-0.5 overflow-hidden rounded" aria-hidden="true">
    {#each parts as p (p.c)}
      <!-- svelte-ignore a11y_no_static_element_interactions (decorative bar; the table below carries the data) -->
      <div
        class="h-full min-w-[3px] basis-0 transition-opacity first:rounded-l last:rounded-r"
        class:opacity-40={hover && hover !== p.c}
        style:background-color={CLASS_COLORS[p.c]}
        style:flex-grow={p.v}
        title="{CLASS_LABELS[p.c]}: {money(p.v)} ({pct(p.v, total)})"
        onpointerenter={() => (hover = p.c)}
        onpointerleave={() => (hover = null)}
      ></div>
    {/each}
  </div>
  <table class="mt-4 w-full text-sm">
    <caption class="sr-only">Assets by class</caption>
    <thead class="sr-only">
      <tr><th scope="col">Class</th><th scope="col">Amount</th><th scope="col">Share of assets</th></tr>
    </thead>
    <tbody>
      {#each parts as p (p.c)}
        <tr
          class="border-t border-line first:border-t-0"
          class:bg-paper={hover === p.c}
          onpointerenter={() => (hover = p.c)}
          onpointerleave={() => (hover = null)}
        >
          <th scope="row" class="py-2 text-left font-normal">
            <span class="mr-2 inline-block size-3 rounded-sm align-[-1px]" style:background-color={CLASS_COLORS[p.c]}></span>{CLASS_LABELS[p.c]}
          </th>
          <td class="py-2 text-right tabular-nums">{money(p.v)}</td>
          <td class="w-20 py-2 text-right tabular-nums text-muted">{pct(p.v, total)}</td>
        </tr>
      {/each}
    </tbody>
  </table>
{:else}
  <p class="hint">Nothing to show yet.</p>
{/if}
