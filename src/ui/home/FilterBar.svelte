<script lang="ts">
// Narrow what the page shows by account, institution, class, tax treatment or text. The filter
// is shared: it stays on as you move between pages, and each page that follows it shows this bar.
import { noFilter, type PortfolioFilter } from "../../core/portfolio/filter";
import { ASSET_CLASSES, type AssetClass, CLASS_LABELS, isLiability, TAX_LABELS, type TaxBucket } from "../../core/portfolio/types";
import { money0 } from "../../lib/format";
import { portfolio } from "../../lib/portfolio.svelte";
import { CLASS_COLORS } from "./classes";

let { note = "" }: { note?: string } = $props();

type ListKey = "accounts" | "institutions" | "classes" | "taxes";
interface Option {
  id: string;
  label: string;
  value: number;
  color?: string;
}

const f = $derived(portfolio.filter);
const s = $derived(portfolio.summary);
const counted = $derived(s.accounts.filter((r) => !isLiability(r.account) && !r.account.excluded && r.value));
const NO_INSTITUTION = "Entered by hand";

const menus = $derived.by<{ key: ListKey; label: string; options: Option[] }[]>(() => {
  const inst = new Map<string, number>();
  for (const r of counted) inst.set(r.account.institution, (inst.get(r.account.institution) ?? 0) + r.value);
  return [
    { key: "accounts", label: "Account", options: counted.map((r) => ({ id: r.account.id, label: r.account.name, value: r.value })) },
    {
      key: "institutions",
      label: "Institution",
      options: [...inst].sort((a, b) => b[1] - a[1]).map(([id, value]) => ({ id, label: id || NO_INSTITUTION, value })),
    },
    {
      key: "classes",
      label: "Class",
      options: ASSET_CLASSES.filter((c) => s.byClass[c] > 0.005).map((c) => ({
        id: c,
        label: CLASS_LABELS[c],
        value: s.byClass[c],
        color: CLASS_COLORS[c],
      })),
    },
    {
      key: "taxes",
      label: "Tax treatment",
      options: (Object.entries(s.byTax) as [TaxBucket, number][])
        .filter(([, v]) => v > 0.005)
        .sort((a, b) => b[1] - a[1])
        .map(([id, value]) => ({ id, label: TAX_LABELS[id], value })),
    },
  ];
});

const has = (key: ListKey, id: string) => (f[key] as string[]).includes(id);
function toggle(key: ListKey, id: string) {
  const list = f[key] as string[];
  const next = has(key, id) ? list.filter((x) => x !== id) : [...list, id];
  portfolio.filter = { ...f, [key]: next as AssetClass[] & TaxBucket[] } as PortfolioFilter;
}

// Every choice in effect, even if it no longer matches anything (so it can always be undone).
const chips = $derived(
  menus.flatMap((m) =>
    (f[m.key] as string[]).map((id) => ({
      key: m.key,
      id,
      label:
        m.options.find((o) => o.id === id)?.label ??
        (m.key === "classes"
          ? CLASS_LABELS[id as AssetClass]
          : m.key === "taxes"
            ? TAX_LABELS[id as TaxBucket]
            : (portfolio.account(id)?.name ?? (id || NO_INSTITUTION))),
    })),
  ),
);

let bar = $state<HTMLElement>();
const closeMenus = (except?: EventTarget | null) => {
  for (const d of bar?.querySelectorAll("details[open]") ?? []) if (d !== except) (d as HTMLDetailsElement).open = false;
};
function onkeydown(e: KeyboardEvent) {
  if (e.key !== "Escape") return;
  const open = bar?.querySelector<HTMLDetailsElement>("details[open]");
  if (!open) return;
  open.open = false;
  open.querySelector("summary")?.focus();
}
</script>

<svelte:window
  onpointerdown={(e) => {
    if (!(e.target instanceof Element && e.target.closest("details") && bar?.contains(e.target))) closeMenus();
  }}
/>

<!-- svelte-ignore a11y_no_static_element_interactions (Escape closes whichever menu is open) -->
<div bind:this={bar} {onkeydown} class="relative">
  <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Filters">
    <input
      class="input min-h-10 w-full text-sm sm:w-56"
      type="search"
      aria-label="Filter by ticker or name"
      placeholder="Ticker or name"
      value={f.text}
      oninput={(e) => (portfolio.filter = { ...portfolio.filter, text: e.currentTarget.value })}
    />
    {#each menus as m (m.key)}
      {#if m.options.length > 1 || f[m.key].length}
        <details class="sm:relative" name="portfolio-filter" ontoggle={(e) => e.currentTarget.open && closeMenus(e.currentTarget)}>
          <summary
            class={[
              "flex min-h-10 cursor-pointer list-none items-center gap-1.5 rounded-xl border px-3 text-sm font-medium select-none [&::-webkit-details-marker]:hidden",
              f[m.key].length ? "border-pine bg-mint text-pine" : "border-line bg-card hover:bg-paper",
            ]}
          >
            {m.label}{#if f[m.key].length}<span class="tabular-nums">· {f[m.key].length}<span class="sr-only"> chosen</span></span>{/if}
            <svg class="size-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2.5 4.5 3.5 3.5 3.5-3.5" /></svg>
          </summary>
          <fieldset class="absolute inset-x-0 z-20 mt-1 max-h-80 sm:right-auto sm:w-72 overflow-y-auto rounded-xl border border-line bg-card p-2 shadow-xl">
            <legend class="sr-only">{m.label}</legend>
            {#each m.options as o (o.id)}
              <label class="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-2 text-sm hover:bg-paper">
                <input type="checkbox" class="size-4 flex-none accent-pine" checked={has(m.key, o.id)} onchange={() => toggle(m.key, o.id)} />
                {#if o.color}<span class="size-2.5 flex-none rounded-sm" style:background-color={o.color}></span>{/if}
                <span class="min-w-0 flex-1 py-1 wrap-anywhere">{o.label}</span>
                <span class="flex-none text-muted tabular-nums">{money0(o.value)}</span>
              </label>
            {/each}
          </fieldset>
        </details>
      {/if}
    {/each}
  </div>
  {#if portfolio.filtering}
    <div class="mt-2 flex flex-wrap items-center gap-2 text-sm">
      {#each chips as c (`${c.key}:${c.id}`)}
        <button type="button" class="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-mint px-3 text-left text-pine hover:bg-line" onclick={() => toggle(c.key, c.id)}>
          <span class="sr-only">Remove filter: </span>{c.label}<span aria-hidden="true">×</span>
        </button>
      {/each}
      <button type="button" class="btn-link min-h-8 text-sm" onclick={() => (portfolio.filter = noFilter())}>Clear filters</button>
      {#if note}<span class="text-muted">{note}</span>{/if}
    </div>
  {/if}
</div>
