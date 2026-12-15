<script lang="ts">
import { staleness, TEMPLATES, type TemplateId } from "../../core/portfolio/manual";
import { isLiability, TAX_LABELS, today } from "../../core/portfolio/types";
import { app } from "../../lib/app.svelte";
import { date as fmtDate, money } from "../../lib/format";
import { portfolio, type ViewAccount } from "../../lib/portfolio.svelte";
import AccountDialog from "./AccountDialog.svelte";
import CsvImport from "./CsvImport.svelte";
import Dialog from "./Dialog.svelte";
import ManualForm from "./ManualForm.svelte";
import PlaidPanel from "./PlaidPanel.svelte";

let addOpen = $state(false);
let template = $state<TemplateId | null>(null);
let csvOpen = $state(false);
let editing = $state<string | null>(null);

const say = (m: string) => (app.notice = m);

const groups = $derived.by(() => {
  const by = new Map<string, ViewAccount[]>();
  for (const a of portfolio.view) {
    const k = a.source === "plaid" ? a.institution || "Linked" : "Entered by you";
    by.set(k, [...(by.get(k) ?? []), a]);
  }
  return [...by.entries()].sort(([x], [y]) => (x === "Entered by you" ? 1 : y === "Entered by you" ? -1 : x.localeCompare(y)));
});

const value = (a: ViewAccount) => (isLiability(a) ? -(a.owed ?? 0) : a.positions.reduce((s, p) => s + p.value, 0));
const ORDER: TemplateId[] = ["investment", "tsp", "private", "crypto", "cash", "real", "liability"];
</script>

<div class="flex flex-col gap-6">
  <section class="card" aria-labelledby="acc-title">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h1 id="acc-title" class="text-2xl font-semibold">Accounts</h1>
      <div class="flex flex-wrap gap-2">
        <button
          type="button"
          class="btn-primary"
          onclick={() => {
            template = null;
            addOpen = true;
          }}>Add by hand</button
        >
        <button type="button" class="btn-secondary" onclick={() => (csvOpen = true)}>Upload a positions file</button>
      </div>
    </div>

    {#if !groups.length}
      <p class="mt-4 text-muted">No accounts yet. Link one with Plaid below, upload a positions file, or add one by hand.</p>
    {/if}
    {#each groups as [label, list] (label)}
      <h2 class="mt-6 font-sans text-sm font-semibold tracking-wide text-muted uppercase">{label}</h2>
      <ul class="mt-2 divide-y divide-line">
        {#each list as a (a.id)}
          {@const st = a.manual ? staleness(a.manual, today()) : null}
          <li>
            <button type="button" class="flex min-h-14 w-full items-center justify-between gap-4 py-2.5 text-left hover:bg-paper" onclick={() => (editing = a.id)}>
              <span>
                <span class="font-medium">{a.name}</span>
                <span class="hint block">
                  {a.manual ? TEMPLATES[a.manual.template].label : isLiability(a) ? "Owed" : TAX_LABELS[a.taxBucket]}
                  · as of {fmtDate(a.asOf)}
                  {#if a.excluded}· <span class="text-amber">left out of totals</span>{/if}
                  {#if st?.stale}· <span class="text-amber">update due</span>{/if}
                </span>
              </span>
              <span class="tabular-nums" class:text-muted={a.excluded}>{money(value(a))}</span>
            </button>
          </li>
        {/each}
      </ul>
    {/each}
  </section>

  <PlaidPanel onmessage={say} />
</div>

<Dialog bind:open={addOpen} title={template ? `Add: ${TEMPLATES[template].label}` : "Add an account by hand"} wide>
  {#if !template}
    <ul class="grid gap-3 sm:grid-cols-2">
      {#each ORDER as t (t)}
        <li>
          <button type="button" class="h-full w-full rounded-xl border border-line p-4 text-left hover:bg-paper" onclick={() => (template = t)}>
            <span class="font-medium">{TEMPLATES[t].label}</span>
            <span class="hint mt-1 block">{TEMPLATES[t].hint}</span>
          </button>
        </li>
      {/each}
    </ul>
  {:else}
    <button type="button" class="btn-link -mt-2 mb-3" onclick={() => (template = null)}>← Choose a different type</button>
    <ManualForm
      {template}
      ondone={() => {
        say("Account added.");
        addOpen = false;
      }}
    />
  {/if}
</Dialog>

<Dialog bind:open={csvOpen} title="Upload a positions file" wide>
  <CsvImport
    ondone={(n) => {
      say(`Imported ${n} account${n === 1 ? "" : "s"}.`);
      csvOpen = false;
    }}
  />
</Dialog>

<AccountDialog bind:accountId={editing} onmessage={say} />
