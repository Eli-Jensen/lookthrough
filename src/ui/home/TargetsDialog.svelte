<script lang="ts">
// Set the target mix: a percent per asset class that adds up to 100.
import { checkTargets, type TargetsDoc } from "../../core/portfolio/targets";
import { ASSET_CLASSES, type AssetClass, CLASS_LABELS } from "../../core/portfolio/types";
import { parseMoney } from "../../lib/format";
import { portfolio } from "../../lib/portfolio.svelte";
import Dialog from "./Dialog.svelte";

let { open = $bindable(false) }: { open?: boolean } = $props();

let vals = $state<Record<AssetClass, string>>(blank());
let error = $state("");
let busy = $state(false);

function blank() {
  return Object.fromEntries(ASSET_CLASSES.map((c) => [c, ""])) as Record<AssetClass, string>;
}
$effect(() => {
  if (!open) return;
  const t = portfolio.targets?.pct ?? {};
  vals = Object.fromEntries(ASSET_CLASSES.map((c) => [c, t[c] ? String(t[c]) : ""])) as Record<AssetClass, string>;
  error = "";
});

const pct = $derived(Object.fromEntries(ASSET_CLASSES.map((c) => [c, parseMoney(vals[c].replace("%", "")) ?? 0])) as TargetsDoc["pct"]);
const total = $derived(Math.round(ASSET_CLASSES.reduce((s, c) => s + (pct[c] ?? 0), 0) * 100) / 100);

/** Today's mix, rounded to whole percents that still add up to 100. */
function fromToday() {
  const s = portfolio.summary;
  if (s.assets <= 0) return;
  const raw = ASSET_CLASSES.map((c) => ({ c, v: (Math.max(0, s.byClass[c]) / s.assets) * 100 }));
  const floor = raw.map((r) => ({ ...r, f: Math.floor(r.v) }));
  let left = 100 - floor.reduce((a, r) => a + r.f, 0);
  for (const r of [...floor].sort((a, b) => b.v - b.f - (a.v - a.f))) if (left-- > 0) r.f += 1;
  vals = Object.fromEntries(floor.map((r) => [r.c, r.f ? String(r.f) : ""])) as Record<AssetClass, string>;
}

async function save(e: SubmitEvent) {
  e.preventDefault();
  const err = checkTargets(pct);
  if (err) {
    error = err;
    return;
  }
  busy = true;
  try {
    await portfolio.setTargets(pct);
    open = false;
  } catch (x) {
    error = (x as Error).message;
  } finally {
    busy = false;
  }
}
async function clear() {
  busy = true;
  try {
    await portfolio.setTargets(null);
    open = false;
  } finally {
    busy = false;
  }
}
</script>

<Dialog bind:open title="Target mix">
  <form class="flex flex-col gap-4" onsubmit={save} novalidate>
    <p class="hint">
      The share of your assets you want in each class. The overview then shows how far today's mix is from it. Nothing is bought or sold.
    </p>
    <div class="grid grid-cols-[1fr_7rem] items-center gap-x-3 gap-y-2">
      {#each ASSET_CLASSES as c (c)}
        <label for="target-{c}" class="text-sm">{CLASS_LABELS[c]}</label>
        <div class="flex items-center gap-1">
          <input id="target-{c}" class="input min-h-10 text-right" inputmode="decimal" autocomplete="off" bind:value={vals[c]} />%
        </div>
      {/each}
      <p class="text-sm font-medium">Total</p>
      <p class="pr-4 text-right text-sm font-medium tabular-nums" class:text-danger={total !== 100} aria-live="polite">{total}%</p>
    </div>
    <p role="alert" class="text-sm text-danger empty:hidden">{error}</p>
    <div class="flex flex-wrap gap-3">
      <button class="btn-primary" disabled={busy}>Save targets</button>
      <button type="button" class="btn-secondary" disabled={busy} onclick={fromToday}>Start from today's mix</button>
      {#if portfolio.targets}
        <button type="button" class="btn-link" disabled={busy} onclick={clear}>Remove targets</button>
      {/if}
    </div>
  </form>
</Dialog>
