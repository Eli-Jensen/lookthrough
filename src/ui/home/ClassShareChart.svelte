<script lang="ts">
// What you own over time: each asset class's share of assets, stacked to 100%.
// Fixed class colors (same as the allocation bar), a thin surface-colored gap between bands,
// a legend, and a crosshair tooltip listing the shares on the day under the pointer.
import type { Point } from "../../core/history/history";
import { ASSET_CLASSES, type AssetClass, CLASS_LABELS } from "../../core/portfolio/types";
import { nearest } from "../../lib/chart";
import { date } from "../../lib/format";
import { CLASS_COLORS } from "./classes";

let { points }: { points: Point[] } = $props();

const H = 200;
const M = { top: 8, right: 12, bottom: 28, left: 40 };
let width = $state(640);
let active = $state<number | null>(null);

const present = $derived(ASSET_CLASSES.filter((k) => points.some((p) => (p.c[k] ?? 0) > 0)));
const share = (p: Point, k: AssetClass) => (p.a > 0 ? Math.max(0, p.c[k] ?? 0) / p.a : 0);
const t = (d: string) => Date.parse(`${d}T00:00:00Z`);

const geo = $derived.by(() => {
  const w = Math.max(200, width);
  const t0 = t(points[0].d);
  const t1 = t(points.at(-1)!.d);
  const single = points.length === 1;
  const x = (d: string) => (single ? M.left : M.left + ((t(d) - t0) / Math.max(1, t1 - t0)) * (w - M.left - M.right));
  const y = (f: number) => M.top + (1 - f) * (H - M.top - M.bottom);
  // Cumulative share below each class, per point.
  const bands = present.map((k, j) => {
    const lower = points.map((p) => present.slice(0, j).reduce((s, q) => s + share(p, q), 0));
    const upper = points.map((p, i) => lower[i] + share(p, k));
    const xsAll = points.map((p) => x(p.d));
    if (single) xsAll.push(w - M.right); // one day: draw it as a flat band across
    const lo = single ? [lower[0], lower[0]] : lower;
    const up = single ? [upper[0], upper[0]] : upper;
    const top = xsAll.map((xx, i) => `${xx.toFixed(1)},${y(up[i]).toFixed(1)}`);
    const bottom = xsAll.map((xx, i) => `${xx.toFixed(1)},${y(lo[i]).toFixed(1)}`).reverse();
    return { k, d: `M${top.join(" L")} L${bottom.join(" L")} Z` };
  });
  return { w, x, y, bands, xs: points.map((p) => x(p.d)) };
});

function move(e: PointerEvent) {
  const r = (e.currentTarget as SVGElement).getBoundingClientRect();
  active = nearest(geo.xs, ((e.clientX - r.left) / r.width) * geo.w);
}
const pct0 = (f: number) => `${Math.round(f * 100)}%`;
</script>

<ul class="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
  {#each present as k (k)}
    <li><span class="mr-1.5 inline-block size-3 rounded-sm align-[-1px]" style:background-color={CLASS_COLORS[k]}></span>{CLASS_LABELS[k]}</li>
  {/each}
</ul>
<div class="relative" bind:clientWidth={width}>
  <svg viewBox="0 0 {geo.w} {H}" class="block h-52 w-full touch-pan-y select-none" aria-hidden="true" onpointermove={move} onpointerdown={move} onpointerleave={() => (active = null)}>
    {#each [0, 0.5, 1] as f (f)}
      <text x={M.left - 8} y={geo.y(f)} dy="0.32em" text-anchor="end" class="fill-muted text-[11px]">{pct0(f)}</text>
    {/each}
    {#each geo.bands as b (b.k)}
      <path d={b.d} fill={CLASS_COLORS[b.k]} class="stroke-card" stroke-width="1.5" stroke-linejoin="round" />
    {/each}
    <text x={M.left} y={H - 8} class="fill-muted text-[11px]">{date(points[0].d)}</text>
    {#if points.length > 1}<text x={geo.w - M.right} y={H - 8} text-anchor="end" class="fill-muted text-[11px]">{date(points.at(-1)!.d)}</text>{/if}
    {#if active !== null && points.length > 1}
      <line x1={geo.xs[active]} x2={geo.xs[active]} y1={M.top} y2={H - M.bottom} class="stroke-ink" stroke-width="1.5" />
    {/if}
  </svg>
  {#if active !== null}
    {@const p = points[active]}
    <div
      class="pointer-events-none absolute top-0 z-10 whitespace-nowrap rounded-lg border border-line bg-card px-3 py-2 text-sm shadow-sm"
      class:-translate-x-full={geo.xs[active] / geo.w > 0.5}
      class:-ml-3={geo.xs[active] / geo.w > 0.5}
      class:ml-3={geo.xs[active] / geo.w <= 0.5}
      style:left="{(geo.xs[active] / geo.w) * 100}%"
    >
      <div class="mb-1 text-muted">{date(p.d)}{p.est ? " (estimated)" : ""}</div>
      {#each [...present].reverse() as k (k)}
        {#if share(p, k) > 0}
          <div class="flex justify-between gap-4 tabular-nums">
            <span><span class="mr-1.5 inline-block size-2.5 rounded-sm" style:background-color={CLASS_COLORS[k]}></span>{CLASS_LABELS[k]}</span>
            <span>{pct0(share(p, k))}</span>
          </div>
        {/if}
      {/each}
    </div>
  {/if}
</div>
