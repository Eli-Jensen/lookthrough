<script lang="ts">
import { app } from "../lib/app.svelte";
import NewPassphrase from "./NewPassphrase.svelte";

let recoveryKey = $state("");
let passphrase = $state("");
let valid = $state(false);

// 52 key characters + 4 checksum characters, ignoring spaces and dashes.
const keyLooksComplete = $derived(recoveryKey.replace(/[\s-]/g, "").length === 56);

function submit(e: SubmitEvent) {
  e.preventDefault();
  if (valid && keyLooksComplete) app.recover(recoveryKey, passphrase);
}
</script>

<section class="card">
  <h1 class="text-3xl font-semibold">Use your recovery key</h1>
  <p class="mt-2 text-muted">Enter the recovery key you saved when you created the vault, then choose a new passphrase. Your data stays as it is.</p>

  <form class="mt-6 flex flex-col gap-5" onsubmit={submit}>
    <input type="text" name="username" autocomplete="username" value={app.email || "lookthrough guest vault"} hidden readonly />
    <div class="field">
      <label class="label" for="recovery-key-input">Recovery key</label>
      <textarea
        class="input min-h-24 py-3 font-mono uppercase"
        id="recovery-key-input"
        name="recovery-key"
        autocomplete="off"
        autocapitalize="characters"
        spellcheck="false"
        required
        aria-describedby="rk-help"
        bind:value={recoveryKey}
      ></textarea>
      <p id="rk-help" class="hint">56 characters in groups of 4. Spaces and dashes don't matter; typos are caught.</p>
    </div>

    <NewPassphrase bind:value={passphrase} bind:valid userInputs={[app.email]} />

    <div class="flex flex-wrap gap-3">
      <button type="submit" class="btn-primary" disabled={!valid || !keyLooksComplete || app.busy}>
        {app.busy ? "Checking…" : "Set new passphrase"}
      </button>
      <button type="button" class="btn-secondary" onclick={() => app.goto("unlock")}>Back</button>
    </div>
  </form>
</section>
