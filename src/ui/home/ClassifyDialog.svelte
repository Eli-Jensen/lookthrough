<script lang="ts">
// Change how one holding is classified, or correct its ticker. Saved as an override keyed by
// Plaid's security id (so it survives a wrong ticker) or by ticker for manual/CSV holdings.
import { findOverride, overrideKey, validMix } from "../../core/portfolio/classify";
import type { HoldingRow } from "../../core/portfolio/summary";
import { ASSET_CLASSES, type AssetClass, CLASS_LABELS, type Mix } from "../../core/portfolio/types";
import { money } from "../../lib/format";
import { portfolio } from "../../lib/portfolio.svelte";
import Dialog from "./Dialog.svelte";

let { holding = $bindable() }: { holding: HoldingRow | null } = $props();

const HOW: Record<string, string> = {
  override: "You chose this.",
  "your-cash-list": "On your cash-equivalents list.",
  template: "Set by the account type.",
  default: "From lookthrough's built-in fund list.",
  plaid: "From the security type Plaid reports.",
  quote: "From the security type the price source reports.",
  unknown: "Not classified yet. It counts as Other until you choose.",
};

let open = $state(false);
let mode = $state<"one" | "split">("one");
let one = $state<AssetClass>("us_stocks");
let split = $state<Record<AssetClass, string>>(Object.fromEntries(ASSET_CLASSES.map((c) => [c, ""])) as Record<AssetClass, string>);
let ticker = $state("");
let error = $state("");
let busy = $state(false);

const sec = $derived(holding?.sample.position.security);
const key = $derived(sec ? overrideKey(sec) : undefined);
const existing = $derived(sec ? findOverride(sec, portfolio.rules) : undefined);

$effect(() => {
  if (!holding) return;
  open = true;
  error = "";
  const parts = Object.entries(holding.mix).filter(([, w]) => (w ?? 0) > 0);
  mode = parts.length > 1 ? "split" : "one";
  one = (parts[0]?.[0] as AssetClass) ?? "other";
  split = Object.fromEntries(
    ASSET_CLASSES.map((c) => [c, holding!.mix[c] ? String(Math.round((holding!.mix[c] ?? 0) * 1000) / 10) : ""]),
  ) as Record<AssetClass, string>;
  ticker = existing?.ticker ?? "";
});

const splitTotal = $derived(ASSET_CLASSES.reduce((s, c) => s + (Number(split[c]) || 0), 0));

async function save(ev: SubmitEvent) {
  ev.preventDefault();
  if (!key) return;
  let mix: Mix;
  if (mode === "one") mix = { [one]: 1 };
  else {
    mix = {};
    for (const c of ASSET_CLASSES) {
      const v = Number(split[c]) || 0;
      if (v > 0) mix[c] = v / 100;
    }
    if (!validMix(mix)) {
      error = `The parts add up to ${Math.round(splitTotal * 10) / 10}%. Make them add up to 100%.`;
      return;
    }
  }
  busy = true;
  try {
    const t = ticker.trim().toUpperCase();
    await portfolio.setOverride(key, { mix, ...(t ? { ticker: t } : {}) });
    open = false;
  } catch (e) {
    error = (e as Error).message;
  } finally {
    busy = false;
  }
}

async function reset() {
  if (!key) return;
  busy = true;
  try {
    await portfolio.setOverride(key, null);
    open = false;
  } finally {
    busy = false;
  }
}
</script>

<Dialog bind:open title="Classify {holding?.ticker ?? holding?.name ?? 'holding'}" onclose={() => (holding = null)}>
  {#if holding}
    <p class="text-muted">
      {holding.name ?? ""}{holding.name ? " · " : ""}{money(holding.value)}
      {#if holding.accounts.length > 1}in {holding.accounts.length} accounts{/if}
    </p>
    <p class="hint mt-1">{HOW[holding.how]}{holding.note ? ` ${holding.note}` : ""}</p>

    {#if !key}
      <p class="mt-4 rounded-xl bg-paper p-4 text-sm">
        This holding has no ticker or security id, so it's classified by its account. Edit the account to change it.
      </p>
    {:else}
      <form class="mt-5 flex flex-col gap-5" onsubmit={save}>
        <fieldset class="flex flex-col gap-2">
          <legend class="label mb-2">What is it?</legend>
          <label class="flex items-center gap-2"><input type="radio" bind:group={mode} value="one" /> One asset class</label>
          {#if mode === "one"}
            <select class="input ml-6 w-auto" bind:value={one} aria-label="Asset class">
              {#each ASSET_CLASSES as c (c)}<option value={c}>{CLASS_LABELS[c]}</option>{/each}
            </select>
          {/if}
          <label class="flex items-center gap-2"><input type="radio" bind:group={mode} value="split" /> A mix (e.g. a target-date or balanced fund)</label>
          {#if mode === "split"}
            <div class="ml-6 grid grid-cols-[1fr_6rem] items-center gap-x-3 gap-y-2">
              {#each ASSET_CLASSES as c (c)}
                <label for="split-{c}" class="text-sm">{CLASS_LABELS[c]}</label>
                <div class="flex items-center gap-1">
                  <input id="split-{c}" class="input min-h-10 text-right" inputmode="decimal" bind:value={split[c]} />%
                </div>
              {/each}
              <p class="text-sm" aria-live="polite">Total</p>
              <p class="text-right text-sm tabular-nums" class:text-danger={Math.abs(splitTotal - 100) > 0.01}>{Math.round(splitTotal * 10) / 10}%</p>
            </div>
          {/if}
        </fieldset>

        <div class="field">
          <label class="label" for="fix-ticker">Correct ticker (optional)</label>
          <input id="fix-ticker" class="input uppercase" bind:value={ticker} autocomplete="off" spellcheck="false" placeholder={holding.ticker ?? ""} />
          <p class="hint">If the institution reports the wrong symbol (for example SHLDQ instead of SHLD), enter the right one.</p>
        </div>

        <p role="alert" class="text-sm text-danger empty:hidden">{error}</p>
        <div class="flex flex-wrap gap-3">
          <button class="btn-primary" disabled={busy}>Save</button>
          {#if existing}
            <button type="button" class="btn-secondary" disabled={busy} onclick={reset}>Use the default again</button>
          {/if}
        </div>
      </form>
    {/if}
  {/if}
</Dialog>
