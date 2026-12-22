<script lang="ts">
// Plaid with the user's own keys. Keys and access tokens live only in the encrypted vault and
// pass through our relay on each call; the relay stores and logs nothing.
import { TRIAL_ITEM_CAP } from "../../core/portfolio/plaid";
import { AUTO_PULL_AFTER_MS, needsRefresh, oldestFirst, PULL_EVERY_MS, PULLS_PER_DAY, refreshState } from "../../core/portfolio/refresh";
import { isBalanceOnly } from "../../core/portfolio/summary";
import { clock } from "../../lib/clock.svelte";
import { ago, until } from "../../lib/format";
import { portfolio } from "../../lib/portfolio.svelte";
import Dialog from "./Dialog.svelte";
import FreshTag from "./FreshTag.svelte";
import RefreshIcon from "./RefreshIcon.svelte";

let { onmessage }: { onmessage: (m: string) => void } = $props();

const s = $derived(portfolio.plaid);
let editingKeys = $state(false);
let env = $state<"production" | "sandbox">("production");
let clientId = $state("");
let secret = $state("");
let error = $state("");
let busy = $state("");
let confirmKind = $state<"investments" | "bank" | null>(null);
let confirmOpen = $state(false);
let removing = $state<{ itemId: string; institution: string } | null>(null);
let removeOpen = $state(false);

const run = async (label: string, fn: () => Promise<unknown>) => {
  busy = label;
  error = "";
  try {
    await fn();
  } catch (e) {
    error = (e as Error).message;
  } finally {
    busy = "";
  }
};

async function saveKeys(ev: SubmitEvent) {
  ev.preventDefault();
  await run("keys", async () => {
    await portfolio.savePlaidKeys({ env, clientId, secret });
    clientId = "";
    secret = "";
    editingKeys = false;
  });
}

function startConnect(kind: "investments" | "bank") {
  if (s?.env === "production") {
    confirmKind = kind;
    confirmOpen = true;
  } else void connect(kind);
}
async function connect(kind: "investments" | "bank") {
  confirmOpen = false;
  await run("connect", async () => {
    const name = await portfolio.connect(kind);
    if (name !== null) onmessage(`Connected ${name || "the account"}.`);
  });
}

async function importFile(ev: Event) {
  const f = (ev.currentTarget as HTMLInputElement).files?.[0];
  (ev.currentTarget as HTMLInputElement).value = "";
  if (!f) return;
  await run("import", async () => {
    const n = await portfolio.importConnections(await f.text());
    onmessage(`Imported ${n} connection${n === 1 ? "" : "s"}. Delete the file now: it holds your Plaid keys in plain text.`);
  });
}

const itemsNeedingHoldings = $derived(
  new Set(portfolio.stored.filter((a) => isBalanceOnly(a) && !a.plaid?.holdingsShared).map((a) => a.plaid!.itemId)),
);
const left = $derived(s ? TRIAL_ITEM_CAP - s.itemsCreated : TRIAL_ITEM_CAP);
</script>

<section class="card" aria-labelledby="plaid-title">
  <h2 id="plaid-title" class="text-xl font-semibold">Linked with Plaid</h2>

  {#if !s || editingKeys}
    <p class="mt-2 text-muted">
      Plaid connects to most US banks and brokerages. You use your own free Plaid account, so your bank data never sits on our
      servers.
    </p>
    <ol class="mt-4 list-decimal space-y-2 pl-5 text-sm">
      <li>
        Create a Plaid account at <a class="underline underline-offset-4" href="https://dashboard.plaid.com/signup" target="_blank" rel="noopener noreferrer">dashboard.plaid.com</a>
        and choose the free <strong>Trial</strong> plan (up to {TRIAL_ITEM_CAP} institutions, free for personal use).
      </li>
      <li>Under Developers → Keys, copy your Client ID and your Production secret.</li>
      <li>Paste them here. They're encrypted with your passphrase before they're saved.</li>
    </ol>
    <form class="mt-5 flex flex-col gap-4" onsubmit={saveKeys}>
      <fieldset class="flex flex-wrap gap-4">
        <legend class="label mb-2">Environment</legend>
        <label class="flex items-center gap-2"><input type="radio" bind:group={env} value="production" /> Production (your real accounts)</label>
        <label class="flex items-center gap-2"><input type="radio" bind:group={env} value="sandbox" /> Sandbox (test data)</label>
      </fieldset>
      <div class="grid gap-4 sm:grid-cols-2">
        <div class="field">
          <label class="label" for="p-id">Client ID</label>
          <input id="p-id" class="input font-mono" bind:value={clientId} autocomplete="off" spellcheck="false" />
        </div>
        <div class="field">
          <label class="label" for="p-secret">{env === "production" ? "Production" : "Sandbox"} secret</label>
          <input id="p-secret" class="input font-mono" type="password" bind:value={secret} autocomplete="off" spellcheck="false" />
        </div>
      </div>
      <div class="flex flex-wrap gap-3">
        <button class="btn-primary" disabled={!!busy}>Save keys</button>
        {#if editingKeys}<button type="button" class="btn-secondary" onclick={() => (editingKeys = false)}>Cancel</button>{/if}
      </div>
    </form>
    {#if !s}
      <div class="mt-6 border-t border-line pt-4">
        <label class="btn-link cursor-pointer" for="p-import">Import connections from a file</label>
        <input id="p-import" class="sr-only" type="file" accept=".json,application/json" onchange={importFile} />
        <p class="hint">For connections you already made with another copy of lookthrough, so you don't link them again.</p>
      </div>
    {/if}
  {:else}
    <p class="hint mt-1">
      {s.env === "production" ? "Production" : "Sandbox (test data)"}
      {#if s.env === "production"}· {s.itemsCreated} of {TRIAL_ITEM_CAP} free connections used{/if}
    </p>
    <ul class="mt-4 divide-y divide-line">
      {#each oldestFirst(s.items, clock.now) as it (it.itemId)}
        {@const rs = refreshState(it, clock.now)}
        <li class="flex flex-wrap items-center justify-between gap-3 py-3" class:old={needsRefresh(it, clock.now)}>
          <div>
            <p class="flex flex-wrap items-center gap-2 font-medium">{it.institution || "Connection"} <FreshTag item={it} /></p>
            <p class="hint">
              {#if it.dataAsOf}Numbers from {ago(it.dataAsOf, clock.now)}, checked {ago(it.lastSync, clock.now)}{:else}Checked {ago(it.lastSync, clock.now)}{/if}
            </p>
            {#if rs.canPull}
              <p class="hint">
                {rs.pullsLeft} of {PULLS_PER_DAY} on-demand updates left today{#if rs.nextPull}, next one {until(rs.nextPull, clock.now)}{/if}
              </p>
            {/if}
            {#if it.error}<p class="mt-1 text-sm text-amber">{it.error.message}</p>{/if}
          </div>
          <div class="flex flex-wrap gap-2">
            <button type="button" class="btn-secondary min-h-10 px-3 text-sm" disabled={!!busy || portfolio.syncing || rs.kind === "wait"} onclick={() => run("refresh", async () => onmessage(await portfolio.refresh([it.itemId])))}>
              <RefreshIcon spinning={portfolio.refreshing.has(it.itemId)} />{portfolio.refreshing.has(it.itemId) ? "Refreshing…" : "Refresh"}<span class="sr-only"> {it.institution}</span>
            </button>
            {#if itemsNeedingHoldings.has(it.itemId)}
              <button type="button" class="btn-secondary min-h-10 px-3 text-sm" disabled={!!busy} onclick={() => run("re", () => portfolio.reconnect(it.itemId, { holdings: true }))}>
                Add holdings access
              </button>
            {/if}
            {#if it.error?.code === "ITEM_LOGIN_REQUIRED"}
              <button type="button" class="btn-secondary min-h-10 px-3 text-sm" disabled={!!busy} onclick={() => run("re", () => portfolio.reconnect(it.itemId))}>Reconnect</button>
            {/if}
            <button
              type="button"
              class="btn-secondary min-h-10 px-3 text-sm"
              disabled={!!busy}
              onclick={() => {
                removing = { itemId: it.itemId, institution: it.institution };
                removeOpen = true;
              }}
            >
              Remove<span class="sr-only"> {it.institution}</span>
            </button>
          </div>
        </li>
      {/each}
    </ul>
    <div class="mt-4 flex flex-wrap gap-3">
      <button type="button" class="btn-primary" disabled={!!busy || left <= 0} onclick={() => startConnect("investments")}>Connect an investment account</button>
      <button type="button" class="btn-secondary" disabled={!!busy || left <= 0} onclick={() => startConnect("bank")}>Connect a bank or card</button>
    </div>
    {#if left <= 0}<p class="hint mt-2">All {TRIAL_ITEM_CAP} free connections are used. Add accounts by hand or with a positions file instead.</p>{/if}
    <p class="hint mt-3">
      Investment accounts: brokerages, IRAs, 401(k)s, HSAs. Bank or card: checking, savings, credit cards and loans. One login covers
      every account at that institution, so refreshing one refreshes them all.
    </p>
    <p class="hint mt-2">
      Plaid updates your accounts by itself about once a day. For investments, Refresh asks for new numbers right away, at most every
      {PULL_EVERY_MS / 60000} minutes and {PULLS_PER_DAY} times a day per connection. That's well inside Plaid's own limit of 20 a day. For
      banks and cards it reads the latest Plaid has, which is free. Unlocking does the same for you, asking for new investment numbers when
      they're over {AUTO_PULL_AFTER_MS / 3600000} hours old.
    </p>
    <div class="mt-4 flex flex-wrap gap-x-4 border-t border-line pt-3">
      <button type="button" class="btn-link text-sm" onclick={() => (editingKeys = true)}>Change keys</button>
      <label class="btn-link cursor-pointer text-sm" for="p-import2">Import connections from a file</label>
      <input id="p-import2" class="sr-only" type="file" accept=".json,application/json" onchange={importFile} />
    </div>
  {/if}
  {#if busy === "connect"}<p class="hint mt-3" role="status">Opening Plaid…</p>{/if}
  <p role="alert" class="mt-3 text-sm text-danger empty:hidden">{error}</p>
</section>

<Dialog bind:open={confirmOpen} title="Use a free connection?">
  <p>
    This uses 1 of your {TRIAL_ITEM_CAP} free Plaid connections ({left} left). Removing a connection later doesn't give it back.
  </p>
  <p class="mt-2 text-muted">One login covers every account you have at that institution.</p>
  <div class="mt-6 flex flex-wrap gap-3">
    <!-- svelte-ignore a11y_autofocus (native modal dialog: focus starts on the safe choice) -->
    <button type="button" class="btn-secondary" autofocus onclick={() => (confirmOpen = false)}>Not now</button>
    <button type="button" class="btn-primary" onclick={() => confirmKind && connect(confirmKind)}>Continue to Plaid</button>
  </div>
</Dialog>

<Dialog bind:open={removeOpen} title="Remove {removing?.institution || 'this connection'}?">
  <p>Its accounts leave your dashboard and Plaid stops sharing them. To add them back you'd link again, which uses a new free connection.</p>
  <div class="mt-6 flex flex-wrap gap-3">
    <!-- svelte-ignore a11y_autofocus (native modal dialog: focus starts on the safe choice) -->
    <button type="button" class="btn-secondary" autofocus onclick={() => (removeOpen = false)}>Keep it</button>
    <button
      type="button"
      class="btn-primary bg-danger hover:bg-danger"
      onclick={() => {
        const r = removing;
        removeOpen = false;
        if (r) void run("remove", () => portfolio.removeItem(r.itemId));
      }}
    >
      Remove
    </button>
  </div>
</Dialog>

<style>
/* Out of date: an amber edge, so it stands out in a list. */
.old {
  margin-inline: calc(var(--spacing) * -3);
  padding-inline: calc(var(--spacing) * 3);
  background: var(--color-amber-bg);
  box-shadow: inset 4px 0 0 var(--color-amber);
}
</style>
