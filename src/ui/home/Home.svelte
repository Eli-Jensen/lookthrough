<script lang="ts">
// Unlocked app: section links (page navigation, so links with aria-current, not ARIA tabs).
import { onMount } from "svelte";
import { app } from "../../lib/app.svelte";
import { portfolio } from "../../lib/portfolio.svelte";
import Accounts from "./Accounts.svelte";
import FreshBar from "./FreshBar.svelte";
import History from "./History.svelte";
import Holdings from "./Holdings.svelte";
import IndividualStocks from "./IndividualStocks.svelte";
import OutsideIndex from "./OutsideIndex.svelte";
import Overview from "./Overview.svelte";
import Review from "./Review.svelte";
import Sectors from "./Sectors.svelte";

type Section = "overview" | "holdings" | "sectors" | "stocks" | "outside" | "history" | "accounts" | "review";
const SECTIONS: { id: Section; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "holdings", label: "Holdings" },
  { id: "sectors", label: "Sectors" },
  { id: "stocks", label: "Individual stocks" },
  { id: "outside", label: "Outside S&P 500" },
  { id: "history", label: "History" },
  { id: "accounts", label: "Accounts" },
  { id: "review", label: "Review" },
];

const fromHash = (): Section => {
  const h = location.hash.replace(/^#\/?/, "");
  return (SECTIONS.find((s) => s.id === h)?.id ?? "overview") as Section;
};
let section = $state<Section>(fromHash());

onMount(() => {
  const on = () => {
    const next = fromHash();
    if (next !== section) app.notice = ""; // a "Saved" message belongs to the page it was said on
    section = next;
  };
  addEventListener("hashchange", on);
  return () => removeEventListener("hashchange", on);
});

$effect(() => {
  if (app.secure) void portfolio.open(app.secure).catch((e) => (app.error = (e as Error).message));
});

const reviewCount = $derived(portfolio.summary.review.length);
</script>

<nav aria-label="Sections" class="-mx-1 mb-6 flex gap-1 overflow-x-auto border-b border-line px-1">
  {#each SECTIONS as s (s.id)}
    <a
      href="#/{s.id}"
      aria-current={section === s.id ? "page" : undefined}
      class="relative flex min-h-11 flex-none items-center gap-2 px-3 font-medium text-muted hover:text-ink aria-[current=page]:text-pine aria-[current=page]:after:absolute aria-[current=page]:after:inset-x-0 aria-[current=page]:after:bottom-0 aria-[current=page]:after:border-b-[3px] aria-[current=page]:after:border-pine"
    >
      {s.label}
      {#if s.id === "review" && reviewCount}
        <span class="rounded-full bg-amber-bg px-2 text-xs text-amber tabular-nums">{reviewCount}<span class="sr-only"> items</span></span>
      {/if}
    </a>
  {/each}
</nav>

{#if !portfolio.loaded}
  <p class="hint py-16 text-center">Decrypting your portfolio…</p>
{:else}
  <FreshBar />
{/if}

{#if !portfolio.loaded}
  <!-- still decrypting -->
{:else if section === "overview"}
  <Overview />
{:else if section === "holdings"}
  <Holdings />
{:else if section === "sectors"}
  <Sectors />
{:else if section === "stocks"}
  <IndividualStocks />
{:else if section === "outside"}
  <OutsideIndex />
{:else if section === "history"}
  <History />
{:else if section === "accounts"}
  <Accounts />
{:else}
  <Review />
{/if}
