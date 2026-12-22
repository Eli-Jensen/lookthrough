<script lang="ts">
// The sort spelled out: "Sort by Class, A to Z, then by Value, largest first". It's how to sort
// by several columns without a Shift key, and the only way when a table is stacked on a phone.
// Small tables show it only once their sort has been changed.
import { dirLabel } from "../../core/table/sort";
import type { AnySort } from "../../lib/table.svelte";

let { sort, always = false, what = "" }: { sort: AnySort; always?: boolean; what?: string } = $props();

const unused = $derived(sort.columns.filter((c) => !sort.keys.some((k) => k.id === c.id)));
const box = "min-h-9 rounded-lg border border-line bg-white px-2 text-sm text-ink";
</script>

{#if always || sort.changed}
  <div class="my-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm" role="group" aria-label={what ? `Sort ${what}` : "Sort"}>
    {#each sort.keys as k, i (k.id)}
      {@const word = i ? "Then by" : "Sort by"}
      <span class="inline-flex items-center gap-1">
        <span class="mr-0.5 text-muted" aria-hidden="true">{word}</span>
        <select class={box} aria-label={word} value={k.id} onchange={(e) => sort.replace(i, e.currentTarget.value)}>
          {#each sort.columns.filter((c) => c.id === k.id || unused.includes(c)) as c (c.id)}<option value={c.id}>{c.label}</option>{/each}
        </select>
        <button type="button" class="{box} hover:bg-paper" onclick={() => sort.flip(i)} title="Reverse the order">
          {dirLabel(sort.column(k.id), k.dir)}<span class="sr-only">, reverse</span>
        </button>
        {#if sort.keys.length > 1}
          <button type="button" class="inline-flex size-9 items-center justify-center rounded-lg text-muted hover:bg-paper hover:text-ink" onclick={() => sort.remove(i)}>
            <span aria-hidden="true">×</span><span class="sr-only">Stop sorting by {sort.column(k.id).label}</span>
          </button>
        {/if}
      </span>
    {/each}
    {#if unused.length && sort.keys.length < 4}
      <button type="button" class="btn-link min-h-9 text-sm" onclick={() => sort.add(unused[0].id)}>{sort.keys.length ? "Add a column" : "Sort"}</button>
    {/if}
    {#if sort.changed}<button type="button" class="btn-link min-h-9 text-sm" onclick={sort.reset}>Reset</button>{/if}
  </div>
{/if}
