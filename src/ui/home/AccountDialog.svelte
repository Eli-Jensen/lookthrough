<script lang="ts">
import { GRANT_LABELS, latest, staleness, TEMPLATES } from "../../core/portfolio/manual";
import { isLiability, TAX_LABELS, type TaxBucket, today } from "../../core/portfolio/types";
import { date as fmtDate, money } from "../../lib/format";
import { portfolio, type ViewAccount } from "../../lib/portfolio.svelte";
import Dialog from "./Dialog.svelte";
import ManualForm from "./ManualForm.svelte";

let { accountId = $bindable(), onmessage }: { accountId: string | null; onmessage: (m: string) => void } = $props();

let open = $state(false);
let mode = $state<"details" | "update" | "delete">("details");
let name = $state("");
let taxBucket = $state<TaxBucket>("brokerage");
let excluded = $state(false);
let error = $state("");

const a = $derived<ViewAccount | undefined>(accountId ? portfolio.account(accountId) : undefined);

$effect(() => {
  if (!accountId) return;
  const acc = portfolio.account(accountId);
  if (!acc) return;
  open = true;
  mode = "details";
  error = "";
  name = acc.name;
  taxBucket = acc.taxBucket;
  excluded = !!acc.excluded;
});

async function saveBasics(ev: SubmitEvent) {
  ev.preventDefault();
  if (!a) return;
  try {
    await portfolio.setPrefs(a.id, { name, taxBucket, excluded });
    open = false;
  } catch (e) {
    error = (e as Error).message;
  }
}

async function del() {
  if (!a) return;
  await portfolio.removeAccount(a.id);
  onmessage(`Deleted ${a.name}.`);
  open = false;
}

const history = $derived(a?.manual ? [...(a.manual.history as { date: string }[])].sort((x, y) => y.date.localeCompare(x.date)) : []);
const stale = $derived(a?.manual ? staleness(a.manual, today()) : null);
const total = $derived(a ? a.positions.reduce((s, p) => s + p.value, 0) : 0);
</script>

<Dialog bind:open title={a?.name ?? "Account"} wide onclose={() => (accountId = null)}>
  {#if a}
    <p class="text-muted">
      {a.institution ? `${a.institution} · ` : ""}{a.manual ? TEMPLATES[a.manual.template].label : "Linked with Plaid"}
      · {isLiability(a) ? `${money(a.owed ?? 0)} owed` : money(total)} · as of {fmtDate(a.asOf)}
    </p>
    {#if a.unvestedValue}<p class="hint mt-1">Unvested, not counted: {money(a.unvestedValue)}</p>{/if}
    {#if stale?.stale}<p class="mt-2 rounded-xl bg-amber-bg px-3 py-2 text-sm text-amber">Last updated {stale.days} days ago.</p>{/if}

    {#if mode === "update" && a.manual}
      <h2 class="mt-6 font-sans text-lg font-semibold">New values</h2>
      <div class="mt-3">
        <ManualForm
          template={a.manual.template}
          account={a}
          ondone={() => {
            onmessage(`Saved new values for ${a.name}.`);
            open = false;
          }}
        />
      </div>
    {:else if mode === "delete"}
      <p class="mt-6">Delete {a.name} and its history? This can't be undone.</p>
      <div class="mt-4 flex gap-3">
        <!-- svelte-ignore a11y_autofocus (native modal dialog: focus starts on the safe choice) -->
        <button type="button" class="btn-secondary" autofocus onclick={() => (mode = "details")}>Keep it</button>
        <button type="button" class="btn-primary bg-danger hover:bg-danger" onclick={del}>Delete</button>
      </div>
    {:else}
      {#if a.manual}
        <button type="button" class="btn-primary mt-5" onclick={() => (mode = "update")}>Update values</button>
      {/if}

      {#if a.positions.length}
        <h2 class="mt-6 font-sans text-base font-semibold">Holdings</h2>
        <ul class="mt-2 divide-y divide-line text-sm">
          {#each a.positions as p (p.id)}
            <li class="flex justify-between gap-3 py-2">
              <span>{p.security.ticker?.startsWith("TSP:") ? p.security.name : (p.security.ticker ?? p.security.name)}{p.taxBucket && p.taxBucket !== a.taxBucket ? ` (${TAX_LABELS[p.taxBucket]})` : ""}</span>
              <span class="tabular-nums">{money(p.value)}{#if p.estimated}<span class="hint block text-right">estimated</span>{/if}</span>
            </li>
          {/each}
        </ul>
      {/if}
      {#if a.manual?.template === "private"}
        <p class="hint mt-2">
          Grants: {a.manual.grants.map((g) => `${g.quantity.toLocaleString()} ${GRANT_LABELS[g.type]}`).join(", ")} · FMV
          {money((latest(a.manual.history) as { fmv: number } | undefined)?.fmv ?? 0)}/share
        </p>
      {/if}

      <form class="mt-6 flex flex-col gap-4 border-t border-line pt-5" onsubmit={saveBasics}>
        <div class="grid gap-4 sm:grid-cols-2">
          <div class="field">
            <label class="label" for="a-name">Name</label>
            <input id="a-name" class="input" bind:value={name} />
          </div>
          {#if !isLiability(a) && a.type !== "property"}
            <div class="field">
              <label class="label" for="a-tax">Tax treatment</label>
              <select id="a-tax" class="input" bind:value={taxBucket}>
                {#each Object.entries(TAX_LABELS) as [k, l] (k)}<option value={k}>{l}</option>{/each}
              </select>
            </div>
          {/if}
        </div>
        <label class="flex items-start gap-2">
          <input type="checkbox" class="mt-1" bind:checked={excluded} />
          <span>Leave out of totals<span class="hint block">It stays listed but doesn't count toward net worth or allocation.</span></span>
        </label>
        <p role="alert" class="text-sm text-danger empty:hidden">{error}</p>
        <div class="flex flex-wrap gap-3">
          <button class="btn-secondary">Save changes</button>
          {#if a.manual}<button type="button" class="btn-link text-danger" onclick={() => (mode = "delete")}>Delete account</button>{/if}
        </div>
      </form>

      {#if history.length > 1}
        <details class="mt-5">
          <summary class="cursor-pointer text-sm font-medium">History ({history.length} entries)</summary>
          <ul class="mt-2 text-sm text-muted">{#each history as h (h.date)}<li>{fmtDate(h.date)}</li>{/each}</ul>
        </details>
      {/if}
    {/if}
  {/if}
</Dialog>
