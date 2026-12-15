<script lang="ts">
// New passphrase + confirmation, with a strength meter. Used by Create and Recover.
import { onMount } from "svelte";
import { MIN_LENGTH, MIN_SCORE, measure, preloadStrength, type Strength, strongEnough } from "../lib/strength";

let { value = $bindable(""), valid = $bindable(false), userInputs = [] as string[] } = $props();

let confirm = $state("");
let show = $state(false);
let strength = $state<Strength | null>(null);

onMount(preloadStrength);

$effect(() => {
  const pw = value;
  if (!pw) {
    strength = null;
    return;
  }
  let stale = false;
  measure(pw, userInputs).then((s) => {
    if (!stale) strength = s;
  });
  return () => {
    stale = true;
  };
});

const strong = $derived(strongEnough(value, strength));
const matches = $derived(confirm.length > 0 && confirm === value);
$effect(() => {
  valid = strong && matches;
});

const labels = ["Very weak", "Weak", "Fair", "Strong", "Very strong"];
const colors = ["bg-danger", "bg-danger", "bg-amber", "bg-pine-600", "bg-pine"];
</script>

<div class="field">
  <label class="label" for="new-password">Passphrase</label>
  <input
    class="input font-mono"
    id="new-password"
    name="new-password"
    type={show ? "text" : "password"}
    autocomplete="new-password"
    autocapitalize="off"
    spellcheck="false"
    minlength={MIN_LENGTH}
    required
    aria-describedby="pw-help pw-meter-text"
    bind:value
  />
  <p id="pw-help" class="hint">
    At least {MIN_LENGTH} characters. Several random words work well, or let your password manager generate one.
  </p>

  <div class="mt-1 flex gap-1" aria-hidden="true">
    {#each [0, 1, 2, 3] as i}
      <span class="h-1.5 flex-1 rounded-full {strength && value && strength.score > i ? colors[strength.score] : 'bg-line'}"></span>
    {/each}
  </div>
  <p id="pw-meter-text" class="text-sm" aria-live="polite">
    {#if value && strength}
      <strong>{labels[strength.score]}.</strong>
      {#if value.length < MIN_LENGTH}
        Needs {MIN_LENGTH - value.length} more character{MIN_LENGTH - value.length === 1 ? "" : "s"}.
      {:else if strength.score < MIN_SCORE}
        {strength.warning || "Too easy to guess."} {strength.suggestions[0] ?? ""}
      {:else}
        Would take about {strength.crackTime} to guess offline.
      {/if}
    {/if}
  </p>
</div>

<div class="field">
  <label class="label" for="confirm-password">Type it again</label>
  <input
    class="input font-mono"
    id="confirm-password"
    name="confirm-password"
    type={show ? "text" : "password"}
    autocomplete="new-password"
    autocapitalize="off"
    spellcheck="false"
    required
    aria-invalid={confirm.length > 0 && !matches}
    aria-describedby="confirm-help"
    bind:value={confirm}
  />
  <p id="confirm-help" class="text-sm {confirm && !matches ? 'text-danger' : 'text-muted'}">
    {confirm && !matches ? "Doesn't match yet." : matches ? "Matches." : " "}
  </p>
</div>

<label class="flex min-h-11 items-center gap-2 text-sm">
  <input type="checkbox" class="size-5 accent-pine" bind:checked={show} />
  Show passphrase
</label>
