<script lang="ts">
// Daily updates: turn the scheduled Worker on or off, and see when it last ran.
import { canDaily } from "../../lib/api";
import { clock } from "../../lib/clock.svelte";
import { ago } from "../../lib/format";
import { portfolio } from "../../lib/portfolio.svelte";

let { onmessage }: { onmessage: (m: string) => void } = $props();
let code = $state("");
let error = $state("");
let busy = $state(false);

async function run(fn: () => Promise<void>, done: string) {
  busy = true;
  error = "";
  try {
    await fn();
    onmessage(done);
  } catch (e) {
    error = (e as Error).message;
  } finally {
    busy = false;
  }
}
const start = (ev: SubmitEvent) => {
  ev.preventDefault();
  void run(async () => {
    await portfolio.startDaily(code);
    code = "";
  }, "Daily updates are on.");
};
const status = $derived(portfolio.dailyStatus);
// It runs every 24 hours; much longer means it stopped.
const late = $derived(!!portfolio.daily && clock.now - Date.parse(status?.at ?? portfolio.daily.since) > 36 * 3600e3);
</script>

{#if canDaily() && portfolio.plaid?.items.length}
  <section class="card" aria-labelledby="daily-title">
    <h2 id="daily-title" class="text-xl font-semibold">Daily updates</h2>
    {#if portfolio.daily}
      <p class="mt-2">
        <strong class="font-semibold">On.</strong>
        {#if status}Last ran {ago(status.at, clock.now)}.{:else if late}It hasn't run yet.{:else}The first run is tonight.{/if}
      </p>
      {#if late}
        <p class="mt-1 text-sm text-amber">It should run every day. Check the Worker "lookthrough-daily" in Cloudflare.</p>
      {:else if status && !status.ok}
        <p class="mt-1 text-sm text-amber">
          It couldn't read everything. If a connection above needs you to sign in, do that. If they all look fine, turn this off, then on again with a new code.
        </p>
      {/if}
      <p class="hint mt-2">Each night's numbers wait encrypted on the server until you unlock, then become points in your history.</p>
      <button type="button" class="btn-secondary mt-4" disabled={busy} onclick={() => run(() => portfolio.stopDaily(), "Daily updates are off, and the server's copy of your keys is deleted.")}>
        Turn off
      </button>
    {:else}
      <p class="mt-2 text-muted">Save a real point in your history every day, even when you don't open the app. Reading what Plaid already has is free and uses none of your on-demand updates.</p>
      <p class="mt-2 text-sm">
        This gives a private Worker on your Cloudflare account its own encrypted copy of your Plaid keys. The server storing them can't
        read them, but <strong class="font-semibold">anyone who gets into your Cloudflare account could</strong>, so protect it with two-factor sign-in.
      </p>
      <form class="mt-4 flex flex-col gap-3" onsubmit={start}>
        <div class="field">
          <label class="label" for="daily-code">Code</label>
          <input id="daily-code" class="input font-mono" type="password" bind:value={code} autocomplete="off" spellcheck="false" aria-describedby="daily-hint" />
          <p id="daily-hint" class="hint">Run <code>bun run deploy daily</code>, then <code>bun run deploy daily-code</code>, which copies it to your clipboard.</p>
        </div>
        <div><button class="btn-primary" disabled={busy || !code.trim()}>Turn on</button></div>
      </form>
    {/if}
    <p role="alert" class="mt-3 text-sm text-danger empty:hidden">{error}</p>
  </section>
{/if}
