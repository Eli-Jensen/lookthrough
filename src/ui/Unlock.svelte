<script lang="ts">
import { app } from "../lib/app.svelte";

let passphrase = $state("");
let show = $state(false);

function submit(e: SubmitEvent) {
  e.preventDefault();
  if (passphrase) app.unlock(passphrase);
}
</script>

<section class="card mx-auto max-w-md">
  <h1 class="text-3xl font-semibold">Unlock your vault</h1>
  <p class="mt-2 text-muted">
    {app.mode === "guest" ? "This browser's guest vault." : `Signed in as ${app.email}.`} Enter your vault passphrase to decrypt your data on
    this device.
  </p>

  <form class="mt-6 flex flex-col gap-4" onsubmit={submit}>
    <input type="text" name="username" autocomplete="username" value={app.email || "lookthrough guest vault"} hidden readonly />
    <div class="field">
      <label class="label" for="current-password">Passphrase</label>
      <!-- svelte-ignore a11y_autofocus -->
      <input
        class="input font-mono"
        id="current-password"
        name="current-password"
        type={show ? "text" : "password"}
        autocomplete="current-password"
        autocapitalize="off"
        spellcheck="false"
        required
        autofocus
        bind:value={passphrase}
      />
    </div>
    <label class="flex min-h-11 items-center gap-2 text-sm">
      <input type="checkbox" class="size-5 accent-pine" bind:checked={show} />
      Show passphrase
    </label>
    <button type="submit" class="btn-primary" disabled={!passphrase || app.busy}>{app.busy ? "Unlocking…" : "Unlock"}</button>
  </form>

  <button type="button" class="btn-link mt-4" onclick={() => app.goto("recover")}>Forgot your passphrase?</button>
</section>
