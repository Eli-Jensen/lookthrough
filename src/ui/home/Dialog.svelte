<script lang="ts">
// Native modal <dialog>: the browser handles focus, Esc, the inert page and focus return.
import type { Snippet } from "svelte";

let {
  open = $bindable(false),
  title,
  wide = false,
  children,
  onclose,
}: { open?: boolean; title: string; wide?: boolean; children: Snippet; onclose?: () => void } = $props();

let el = $state<HTMLDialogElement>();
const id = `dlg-${Math.random().toString(36).slice(2, 8)}`;

$effect(() => {
  if (!el) return;
  if (open && !el.open) el.showModal();
  else if (!open && el.open) el.close();
});
</script>

<dialog
  bind:this={el}
  aria-labelledby={id}
  closedby="any"
  class="dialog {wide ? 'max-w-3xl' : 'max-w-lg'}"
  onclose={() => {
    open = false;
    onclose?.();
  }}
>
  {#if open}
    <div class="flex items-start justify-between gap-4">
      <h1 id={id} class="text-2xl font-semibold">{title}</h1>
      <button type="button" class="btn-secondary min-h-10 px-3" onclick={() => el?.close()}>Close</button>
    </div>
    <div class="mt-4">{@render children()}</div>
  {/if}
</dialog>
