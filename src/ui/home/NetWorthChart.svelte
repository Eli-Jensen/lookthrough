<script lang="ts">
// Net worth over time: one 2px line on a quiet grid, estimated stretches dashed, a crosshair
// with a tooltip on hover, and arrow keys (it's a slider for keyboards and screen readers).
// SVG presentation attributes and classes only; dynamic positions go through style: directives.
import type { Point } from "../../core/history/history";
import { moneyShort, nearest, niceTicks, segments } from "../../lib/chart";
import { date, money0 } from "../../lib/format";

let { points }: { points: Point[] } = $props();

const H = 240;
const M = { top: 12, right: 12, bottom: 28, left: 56 };
let width = $state(640);
let active = $state<number | null>(null);

const t = (d: string) => Date.parse(`${d}T00:00:00Z`);
const geo = $derived.by(() => {
  const w = Math.max(200, width);
  const t0 = t(points[0].d);
  const t1 = t(points.at(-1)!.d);
  const vals = points.map((p) => p.nw);
  const ticks = niceTicks(Math.min(...vals), Math.max(...vals), 4);
  const y0 = ticks[0];
  const y1 = ticks.at(-1)!;
  const x = (d: string) => M.left + ((t(d) - t0) / Math.max(1, t1 - t0)) * (w - M.left - M.right);
  const y = (v: number) => M.top + (1 - (v - y0) / Math.max(1, y1 - y0)) * (H - M.top - M.bottom);
  const xy = points.map((p) => ({ x: x(p.d), y: y(p.nw), est: !!p.est }));
  const nX = Math.min(5, points.length);
  const xTicks = [...new Set(Array.from({ length: nX }, (_, i) => Math.round((i * (points.length - 1)) / Math.max(1, nX - 1))))];
  return { w, xy, ticks, y, xTicks };
});
const runs = $derived(segments(geo.xy));
const xs = $derived(geo.xy.map((p) => p.x));

function move(e: PointerEvent) {
  const r = (e.currentTarget as SVGElement).getBoundingClientRect();
  active = nearest(xs, ((e.clientX - r.left) / r.width) * geo.w);
}
function key(e: KeyboardEvent) {
  const n = points.length;
  const i = active ?? n - 1;
  const next =
    e.key === "ArrowLeft" || e.key === "ArrowDown"
      ? Math.max(0, i - 1)
      : e.key === "ArrowRight" || e.key === "ArrowUp"
        ? Math.min(n - 1, i + 1)
        : e.key === "Home"
          ? 0
          : e.key === "End"
            ? n - 1
            : null;
  if (next === null) return;
  e.preventDefault();
  active = next;
}
const shown = $derived(active ?? points.length - 1);
const label = (p: Point) => `${date(p.d)}: ${money0(p.nw)}${p.est ? " (estimated)" : ""}`;
const dateShort = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString(
    "en-US",
    points.length > 400 ? { month: "short", year: "numeric" } : { month: "short", day: "numeric" },
  );
</script>

<div class="relative" bind:clientWidth={width}>
  <div
    role="slider"
    tabindex="0"
    aria-label="Net worth over time"
    aria-valuemin={0}
    aria-valuemax={points.length - 1}
    aria-valuenow={shown}
    aria-valuetext={label(points[shown])}
    class="rounded-lg outline-offset-2"
    onkeydown={key}
    onblur={() => (active = null)}
  >
    <svg viewBox="0 0 {geo.w} {H}" class="block h-60 w-full touch-pan-y select-none" aria-hidden="true" onpointermove={move} onpointerdown={move} onpointerleave={() => (active = null)}>
      {#each geo.ticks as v (v)}
        <line x1={M.left} x2={geo.w - M.right} y1={geo.y(v)} y2={geo.y(v)} class="stroke-line" stroke-width="1" />
        <text x={M.left - 8} y={geo.y(v)} dy="0.32em" text-anchor="end" class="fill-muted text-[11px] tabular-nums">{moneyShort(v)}</text>
      {/each}
      {#each geo.xTicks as i (i)}
        <text x={geo.xy[i].x} y={H - 8} text-anchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"} class="fill-muted text-[11px]">
          {dateShort(points[i].d)}
        </text>
      {/each}
      {#each runs as r, i (i)}
        <path d={r.d} fill="none" class="stroke-pine" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" stroke-dasharray={r.est ? "4 4" : undefined} />
      {/each}
      {#if points.length === 1}
        <circle cx={geo.xy[0].x} cy={geo.xy[0].y} r="4" class="fill-pine" />
      {/if}
      {#if active !== null}
        {@const p = geo.xy[active]}
        <line x1={p.x} x2={p.x} y1={M.top} y2={H - M.bottom} class="stroke-muted" stroke-width="1" />
        <circle cx={p.x} cy={p.y} r="5" class="fill-pine stroke-card" stroke-width="2" />
      {/if}
    </svg>
  </div>
  {#if active !== null}
    {@const p = points[active]}
    <div
      class="pointer-events-none absolute top-0 z-10 whitespace-nowrap rounded-lg border border-line bg-card px-3 py-2 text-sm shadow-sm"
      class:-translate-x-full={geo.xy[active].x / geo.w > 0.5}
      class:-ml-3={geo.xy[active].x / geo.w > 0.5}
      class:ml-3={geo.xy[active].x / geo.w <= 0.5}
      style:left="{(geo.xy[active].x / geo.w) * 100}%"
    >
      <div class="text-muted">{date(p.d)}</div>
      <div class="font-medium tabular-nums">{money0(p.nw)}</div>
      {#if p.est}<div class="text-xs text-muted">Estimated from market prices</div>{/if}
    </div>
  {/if}
</div>
