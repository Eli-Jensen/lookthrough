<script lang="ts">
// A column heading you can sort by. Shift adds the column to the sort instead of replacing it.
import type { Snippet } from "svelte";
import type { AnySort } from "../../lib/table.svelte";

let {
  sort,
  id,
  right = false,
  class: cls = "",
  children,
}: { sort: AnySort; id: string; right?: boolean; class?: string; children?: Snippet } = $props();

const at = $derived(sort.keys.findIndex((k) => k.id === id));
const dir = $derived(sort.keys[at]?.dir);
</script>

<!-- aria-sort belongs on one heading only: the first key. -->
<th scope="col" class={["font-medium", right && "text-right", cls]} aria-sort={at === 0 ? (dir === "asc" ? "ascending" : "descending") : undefined}>
  <button
    type="button"
    class={["group inline-flex min-h-8 items-center gap-1 rounded font-medium select-none hover:text-ink", right && "flex-row-reverse", at >= 0 && "text-ink"]}
    title="Sort by this column. Shift-click to sort by it as well."
    onclick={(e) => sort.choose(id, e.shiftKey)}
  >
    <span>{#if children}{@render children()}{:else}{sort.column(id).label}{/if}</span>
    <span class="inline-flex flex-none items-center" aria-hidden="true">
      <svg class={["size-3 transition-transform", dir === "asc" && "rotate-180", !dir && "opacity-0 group-hover:opacity-50 group-focus-visible:opacity-50"]} viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2v8M2.5 6.5 6 10l3.5-3.5" /></svg>
      {#if dir && sort.keys.length > 1}<span class="text-[0.6875rem] tabular-nums">{at + 1}</span>{/if}
    </span>
    {#if at > 0}<span class="sr-only">(sort {at + 1}, {dir === "asc" ? "ascending" : "descending"})</span>{/if}
  </button>
</th>
