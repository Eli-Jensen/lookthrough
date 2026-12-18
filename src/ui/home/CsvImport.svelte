<script lang="ts">
// Upload a positions file exported from a brokerage or HSA site. It's read and parsed here in
// the browser; only the resulting holdings are saved (encrypted), never the file itself.
import { type ColumnMap, type CsvResult, guessTaxBucket, parsePositionsCsv } from "../../core/portfolio/csv";
import type { InvestmentEntry, ManualHolding } from "../../core/portfolio/manual";
import { TAX_LABELS, type TaxBucket, today } from "../../core/portfolio/types";
import { money } from "../../lib/format";
import { portfolio } from "../../lib/portfolio.svelte";

let { ondone }: { ondone: (n: number) => void } = $props();

let text = $state("");
let fileName = $state("");
let result = $state.raw<CsvResult | null>(null);
let columns = $state<ColumnMap>({});
let dest = $state<{ target: string; name: string; taxBucket: TaxBucket }[]>([]);
let error = $state("");
let busy = $state(false);

const manualInvestments = $derived(portfolio.stored.filter((a) => a.manual?.template === "investment"));

async function pick(ev: Event) {
  const f = (ev.currentTarget as HTMLInputElement).files?.[0];
  error = "";
  result = null;
  if (!f) return;
  if (f.size > 5_000_000) {
    error = "That file is over 5 MB, which is too big for a positions export.";
    return;
  }
  fileName = f.name;
  text = await f.text();
  parse();
}

function parse(custom?: ColumnMap) {
  const r = parsePositionsCsv(text, custom ? { columns: custom } : {});
  result = r;
  columns = { ...r.columns };
  // A file uploaded again updates the account it made last time, not a duplicate.
  dest = r.accounts.map((a) => ({
    target: manualInvestments.find((m) => m.name === a.label)?.id ?? "new",
    name: a.label,
    taxBucket: guessTaxBucket(a.label),
  }));
  if (!r.accounts.length) error = r.warnings[0] ?? "No holdings found in that file.";
}

const FIELDS: [keyof ColumnMap, string][] = [
  ["ticker", "Ticker / symbol"],
  ["name", "Name / description"],
  ["quantity", "Quantity"],
  ["price", "Price"],
  ["value", "Value"],
  ["account", "Account"],
];

function setColumn(k: keyof ColumnMap, v: string) {
  const next = { ...columns };
  if (v === "") delete next[k];
  else next[k] = Number(v);
  columns = next;
}

async function importAll() {
  if (!result) return;
  busy = true;
  error = "";
  try {
    const date = result.asOf ?? today();
    let n = 0;
    for (const [i, a] of result.accounts.entries()) {
      const d = dest[i];
      if (d.target === "skip") continue;
      let cash = 0;
      const holdings: ManualHolding[] = [];
      for (const p of a.positions) {
        if (!p.security.ticker && p.fixedMix?.cash) {
          cash += p.value;
          continue;
        }
        holdings.push({
          ticker: p.security.ticker,
          name: p.security.name,
          quantity: p.quantity,
          price: p.price,
          value: p.value,
        });
      }
      const entry: InvestmentEntry = {
        date,
        holdings,
        cash: cash ? Math.round(cash * 100) / 100 : undefined,
        note: `Imported from ${fileName}`,
      };
      if (d.target === "new") {
        await portfolio.addManual({
          name: d.name,
          institution: "",
          taxBucket: d.taxBucket,
          spec: { template: "investment", history: [entry] },
        });
      } else {
        const acc = portfolio.stored.find((x) => x.id === d.target);
        if (acc?.manual?.template !== "investment") throw new Error("That account can't take holdings.");
        const history = [...acc.manual.history.filter((e) => e.date !== date), entry].sort((x, y) => x.date.localeCompare(y.date));
        await portfolio.updateManual(acc.id, { spec: { template: "investment", history } });
      }
      n++;
    }
    ondone(n);
  } catch (e) {
    error = (e as Error).message;
  } finally {
    busy = false;
  }
}
</script>

<div class="flex flex-col gap-5">
  <div class="field">
    <label class="label" for="csv-file">Positions file (.csv)</label>
    <input id="csv-file" class="input py-2" type="file" accept=".csv,text/csv" onchange={pick} />
    <p class="hint">
      Download "positions" or "portfolio" as CSV from your brokerage or HSA site. Fidelity, E*TRADE, Schwab and Vanguard files are
      recognized; others usually work too. The file is read on this device and isn't uploaded anywhere.
    </p>
  </div>

  {#if result && (result.accounts.length || result.header.length)}
    <details class="rounded-xl border border-line p-4" open={!result.accounts.length}>
      <summary class="cursor-pointer font-medium">Columns{result.format !== "generic" ? ` (${result.format} format)` : ""}</summary>
      <div class="mt-3 grid gap-3 sm:grid-cols-2">
        {#each FIELDS as [k, label] (k)}
          <label class="field">
            <span class="label">{label}</span>
            <select class="input" value={columns[k] === undefined ? "" : String(columns[k])} onchange={(e) => setColumn(k, e.currentTarget.value)}>
              <option value="">(none)</option>
              {#each result.header as h, i (i)}<option value={String(i)}>{h || `Column ${i + 1}`}</option>{/each}
            </select>
          </label>
        {/each}
      </div>
      <button type="button" class="btn-secondary mt-3" onclick={() => parse(columns)}>Read the file again with these columns</button>
    </details>
  {/if}

  {#if result?.accounts.length}
    {#each result.accounts as a, i (i)}
      {@const total = a.positions.reduce((s, p) => s + p.value, 0)}
      <section class="rounded-xl border border-line p-4" aria-label={a.label}>
        <h2 class="font-sans text-base font-semibold">{a.label}</h2>
        <p class="hint">{a.positions.length} holdings · {money(total)}{result.asOf ? ` · as of ${result.asOf}` : ""}</p>
        <ul class="mt-2 flex flex-wrap gap-1.5 text-xs">
          {#each a.positions.slice(0, 12) as p (p.id)}<li class="rounded bg-paper px-2 py-1">{p.security.ticker ?? p.security.name}</li>{/each}
          {#if a.positions.length > 12}<li class="px-2 py-1 text-muted">+{a.positions.length - 12} more</li>{/if}
        </ul>
        <div class="mt-3 grid gap-3 sm:grid-cols-2">
          <label class="field">
            <span class="label">Save to</span>
            <select class="input" bind:value={dest[i].target}>
              <option value="new">A new account</option>
              {#each manualInvestments as m (m.id)}<option value={m.id}>Update {m.name}</option>{/each}
              <option value="skip">Don't import</option>
            </select>
          </label>
          {#if dest[i].target === "new"}
            <label class="field">
              <span class="label">Tax treatment</span>
              <select class="input" bind:value={dest[i].taxBucket}>
                {#each Object.entries(TAX_LABELS) as [k, l] (k)}<option value={k}>{l}</option>{/each}
              </select>
            </label>
            <label class="field sm:col-span-2">
              <span class="label">Account name</span>
              <input class="input" bind:value={dest[i].name} />
            </label>
          {/if}
        </div>
      </section>
    {/each}
    {#if result.warnings.length}
      <ul class="hint list-disc pl-5">{#each result.warnings as w (w)}<li>{w}</li>{/each}</ul>
    {/if}
  {/if}

  <p role="alert" class="text-sm text-danger empty:hidden">{error}</p>
  {#if result?.accounts.length}
    <button type="button" class="btn-primary self-start" disabled={busy} onclick={importAll}>{busy ? "Importing…" : "Import"}</button>
  {/if}
</div>
