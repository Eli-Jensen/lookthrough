<script lang="ts">
import type { Point } from "../../core/history/history";
import { today } from "../../core/portfolio/types";
import { inRange } from "../../lib/chart";
import { date, money0 } from "../../lib/format";
import { portfolio } from "../../lib/portfolio.svelte";
import { TableSort } from "../../lib/table.svelte";
import ClassShareChart from "./ClassShareChart.svelte";
import NetWorthChart from "./NetWorthChart.svelte";
import SortBar from "./SortBar.svelte";
import SortHead from "./SortHead.svelte";

const RANGES = [
  { id: "1m", label: "1M", days: 31 },
  { id: "3m", label: "3M", days: 92 },
  { id: "1y", label: "1Y", days: 366 },
  { id: "all", label: "All", days: 0 },
] as const;
let range = $state<(typeof RANGES)[number]["id"]>("1y");

const all = $derived(portfolio.history.points);
const points = $derived(inRange(all, today(), RANGES.find((r) => r.id === range)!.days));
const change = $derived.by(() => {
  if (points.length < 2) return null;
  const a = points[0];
  const b = points.at(-1)!;
  const diff = b.nw - a.nw;
  return { diff, pct: a.nw ? diff / Math.abs(a.nw) : 0, from: a.d };
});
const anyEst = $derived(points.some((p) => p.est));
const signed = (n: number) => `${n >= 0 ? "+" : "−"}${money0(Math.abs(n))}`;
const signedPct = (f: number) => `${f >= 0 ? "+" : "−"}${(Math.abs(f) * 100).toFixed(1)}%`;
const sort = new TableSort<Point>(
  [
    { id: "d", label: "Date", kind: "date", get: (p) => p.d },
    { id: "nw", label: "Net worth", kind: "number", get: (p) => p.nw },
    { id: "a", label: "Assets", kind: "number", get: (p) => p.a },
    { id: "l", label: "Owed", kind: "number", get: (p) => p.l },
  ],
  [{ id: "d", dir: "desc" }],
);
</script>

{#if !all.length}
  <section class="card" aria-labelledby="hist-title">
    <h1 id="hist-title" class="text-2xl font-semibold">History</h1>
    <p class="mt-2 text-muted">Your history starts the first time you add an account. Each visit adds a day.</p>
  </section>
{:else}
  <div class="flex flex-col gap-6">
    <section class="card" aria-labelledby="hist-title">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 id="hist-title" class="text-2xl font-semibold">Net worth over time</h1>
          {#if change}
            <p class="mt-1 tabular-nums">
              <span class="font-medium">{money0(points.at(-1)!.nw)}</span>
              <span class="text-muted">· {signed(change.diff)} ({signedPct(change.pct)}) since {date(change.from)}</span>
            </p>
          {/if}
        </div>
        <div class="flex rounded-xl border border-line p-0.5" role="group" aria-label="Time range">
          {#each RANGES as r (r.id)}
            <button
              type="button"
              class="min-h-10 min-w-11 rounded-lg px-3 text-sm font-medium"
              class:bg-pine={range === r.id}
              class:text-card={range === r.id}
              aria-pressed={range === r.id}
              onclick={() => (range = r.id)}>{r.label}</button
            >
          {/each}
        </div>
      </div>

      {#if points.length < 2}
        <p class="mt-4 text-muted">
          History starts {date(all[0].d)}. Come back on another day to see a line; days you skip are filled in from market prices.
        </p>
      {:else}
        <div class="mt-4"><NetWorthChart {points} /></div>
        <p class="hint mt-2">
          {anyEst
            ? "Dashed stretches are estimates: market prices applied to what you held at your last visit, for days with no update. Daily updates, on the Accounts page, fill those with real numbers."
            : "One point per day you open the app. Days you skip are filled in from market prices and shown dashed."}
        </p>
      {/if}

      <details class="mt-4">
        <summary class="cursor-pointer text-sm font-medium">Show as a table</summary>
        <SortBar {sort} what="days" />
        <div class="table-wrap mt-2 max-h-80 overflow-y-auto" role="region" aria-label="Net worth by day" tabindex="-1">
          <table class="w-full text-sm">
            <thead>
              <tr class="text-left text-muted">
                <SortHead {sort} id="d" />
                <SortHead {sort} id="nw" right />
                <SortHead {sort} id="a" right />
                <SortHead {sort} id="l" right />
              </tr>
            </thead>
            <tbody>
              {#each sort.apply(points) as p (p.d)}
                <tr class="border-t border-line">
                  <th scope="row" class="py-1.5 text-left font-normal">{date(p.d)}{p.est ? " (est.)" : ""}</th>
                  <td class="py-1.5 text-right tabular-nums">{money0(p.nw)}</td>
                  <td class="py-1.5 text-right tabular-nums">{money0(p.a)}</td>
                  <td class="py-1.5 text-right tabular-nums">{money0(p.l)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      </details>
    </section>

    <section class="card" aria-labelledby="mix-title">
      <h2 id="mix-title" class="text-xl font-semibold">What you own over time</h2>
      <p class="hint mt-1 mb-4">Each class's share of your assets.</p>
      <ClassShareChart {points} />
    </section>
  </div>
{/if}
