<script lang="ts">
import { TEMPLATES, type TemplateId } from "../../core/portfolio/manual";
import { app } from "../../lib/app.svelte";
import { portfolio } from "../../lib/portfolio.svelte";
import AccountDialog from "./AccountDialog.svelte";
import AccountGroups from "./AccountGroups.svelte";
import CsvImport from "./CsvImport.svelte";
import DailyPanel from "./DailyPanel.svelte";
import Dialog from "./Dialog.svelte";
import ManualForm from "./ManualForm.svelte";
import PlaidPanel from "./PlaidPanel.svelte";
import RefreshAll from "./RefreshAll.svelte";

let addOpen = $state(false);
let template = $state<TemplateId | null>(null);
let csvOpen = $state(false);
let editing = $state<string | null>(null);

const say = (m: string) => (app.notice = m);

const ORDER: TemplateId[] = ["investment", "tsp", "private", "crypto", "cash", "real", "liability"];
</script>

<div class="flex flex-col gap-6">
  <section class="card" aria-labelledby="acc-title">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h1 id="acc-title" class="text-2xl font-semibold">Accounts</h1>
      <div class="flex flex-wrap gap-2">
        <RefreshAll />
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

    {#if portfolio.view.length}
      <AccountGroups onedit={(id) => (editing = id)} />
    {:else}
      <p class="mt-4 text-muted">No accounts yet. Link one with Plaid below, upload a positions file, or add one by hand.</p>
    {/if}
  </section>

  <PlaidPanel onmessage={say} />
  <DailyPanel onmessage={say} />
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
