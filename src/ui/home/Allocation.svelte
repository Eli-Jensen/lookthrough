<script lang="ts">
// Thin segmented bar + a list carrying each class's name, amount and share. With a target
// mix set, the list adds Target and Difference columns (informational; no buy/sell advice).
// Styles are set through CSSOM (style: directives), which our CSP allows; style attributes aren't.
import { type DriftRow, drift, hasTargets, type TargetsDoc } from "../../core/portfolio/targets";
import { ASSET_CLASSES, type AssetClass, CLASS_LABELS } from "../../core/portfolio/types";
import { money, money0, pct } from "../../lib/format";
import { TableSort } from "../../lib/table.svelte";
import { CLASS_COLORS } from "./classes";
import SortBar from "./SortBar.svelte";
import SortHead from "./SortHead.svelte";

let { byClass, total, targets = null }: { byClass: Record<AssetClass, number>; total: number; targets?: TargetsDoc | null } = $props();

const parts = $derived(ASSET_CLASSES.filter((c) => byClass[c] > 0.005).map((c) => ({ c, v: byClass[c] })));
const rows = $derived(hasTargets(targets) ? drift(byClass, total, targets.pct) : null);
let hover = $state<AssetClass | null>(null);

const sort = new TableSort<{ c: AssetClass; v: number }>([
  { id: "class", label: "Class", kind: "text", get: (r) => CLASS_LABELS[r.c] },
  { id: "value", label: "Amount", kind: "number", get: (r) => r.v },
  { id: "share", label: "Share", kind: "number", get: (r) => r.v },
]);
const targetSort = new TableSort<DriftRow>([
  { id: "class", label: "Class", kind: "text", get: (r) => CLASS_LABELS[r.c] },
  { id: "now", label: "Now", kind: "number", get: (r) => r.actual },
  { id: "target", label: "Target", kind: "number", get: (r) => r.target },
  { id: "diff", label: "Difference", kind: "number", get: (r) => r.diff },
]);

const pts = (n: number) => (Math.abs(n) < 0.05 ? "On target" : `${n > 0 ? "+" : "−"}${Math.abs(n).toFixed(1)} pts`);
const dollars = (n: number) => `${n > 0 ? "+" : "−"}${money0(Math.abs(n))}`;
const pct1 = (n: number) => `${n.toFixed(1)}%`;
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
  {#if rows}
    <div class="mt-3"><SortBar sort={targetSort} what="classes" /></div>
    <table class="mt-1 w-full text-sm">
      <caption class="sr-only">Assets by class, against your target mix</caption>
      <thead>
        <tr class="text-left text-muted">
          <SortHead sort={targetSort} id="class" />
          <SortHead sort={targetSort} id="now" right />
          <SortHead sort={targetSort} id="target" right />
          <SortHead sort={targetSort} id="diff" right />
        </tr>
      </thead>
      <tbody>
        {#each targetSort.apply(rows) as r (r.c)}
          <tr
            class="border-t border-line"
            class:bg-paper={hover === r.c}
            onpointerenter={() => (hover = r.c)}
            onpointerleave={() => (hover = null)}
          >
            <th scope="row" class="py-2 text-left font-normal">
              <span class="mr-2 inline-block size-3 rounded-sm align-[-1px]" style:background-color={CLASS_COLORS[r.c]}></span>{CLASS_LABELS[r.c]}
              <span class="block pl-5 text-xs text-muted tabular-nums">{money(byClass[r.c])}</span>
            </th>
            <td class="py-2 text-right align-top tabular-nums">{pct1(r.actual)}</td>
            <td class="py-2 text-right align-top tabular-nums text-muted">{pct1(r.target)}</td>
            <td class="py-2 text-right align-top tabular-nums">
              {pts(r.diff)}
              {#if Math.abs(r.diff) >= 0.05}<span class="block text-xs text-muted">{dollars(r.dollars)}</span>{/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  {:else}
    <div class="mt-3"><SortBar {sort} what="classes" /></div>
    <table class="mt-1 w-full text-sm">
      <caption class="sr-only">Assets by class</caption>
      <thead class="text-left text-muted">
        <tr><SortHead {sort} id="class" /><SortHead {sort} id="value" right /><SortHead {sort} id="share" right /></tr>
      </thead>
      <tbody>
        {#each sort.apply(parts) as p (p.c)}
          <tr
            class="border-t border-line"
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
  {/if}
{:else}
  <p class="hint">Nothing to show yet.</p>
{/if}
