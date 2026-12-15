<script lang="ts">
import { app } from "../lib/app.svelte";
import NewPassphrase from "./NewPassphrase.svelte";

let passphrase = $state("");
let valid = $state(false);
let understood = $state(false);

function submit(e: SubmitEvent) {
  e.preventDefault();
  if (valid && understood) app.create(passphrase);
}
</script>

<section class="card">
  <h1 class="text-3xl font-semibold">Create your vault passphrase</h1>
  <p class="mt-2 text-muted">
    This passphrase encrypts everything you add. It never leaves this device, so <strong class="text-ink">we can't reset it</strong>. Next
    you'll get a recovery key as a backup.
  </p>

  <form class="mt-6 flex flex-col gap-5" onsubmit={submit}>
    <!-- Lets password managers save the passphrase under the right account. -->
    <input type="text" name="username" autocomplete="username" value={app.email || "lookthrough guest vault"} hidden readonly />

    <NewPassphrase bind:value={passphrase} bind:valid userInputs={[app.email]} />

    <label class="flex items-start gap-3 rounded-xl bg-amber-bg p-4 text-sm text-ink">
      <input type="checkbox" class="mt-0.5 size-5 shrink-0 accent-pine" bind:checked={understood} required />
      <span>I understand that if I lose both this passphrase and my recovery key, my data can't be recovered by anyone.</span>
    </label>

    <button type="submit" class="btn-primary self-start" disabled={!valid || !understood || app.busy}>
      {app.busy ? "Creating vault…" : "Create vault"}
    </button>
  </form>
</section>
