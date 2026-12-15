<script lang="ts">
import { app } from "../lib/app.svelte";

const key = app.recoveryKey ?? "";
let saved = $state(false);
let copyMsg = $state("");
let timer: ReturnType<typeof setTimeout> | undefined;

async function copy() {
  clearTimeout(timer);
  copyMsg = "";
  try {
    await navigator.clipboard.writeText(key);
    copyMsg = "Copied";
  } catch {
    copyMsg = "Copy failed: select the key and copy it by hand";
  }
  timer = setTimeout(() => (copyMsg = ""), 2500);
}

function download() {
  const text = [
    "lookthrough recovery key",
    "",
    key,
    "",
    `Created ${new Date().toISOString().slice(0, 10)}${app.email ? ` for ${app.email}` : " (guest vault in one browser)"}.`,
    "This key unlocks your vault if you forget your passphrase. Anyone who has it AND",
    "access to your account can read your data. Store it offline, like a password manager or printed copy.",
    "",
  ].join("\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: "lookthrough-recovery-key.txt" });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
</script>

<!-- Closing or reloading now would lose the key for good, so ask the browser to confirm. -->
<svelte:window onbeforeunload={(e) => e.preventDefault()} />

<section class="card" aria-labelledby="rk-title">
  <h1 id="rk-title" class="text-3xl font-semibold">Save your recovery key</h1>
  <p class="mt-2 text-muted">
    If you forget your passphrase, this key is the <strong class="text-ink">only</strong> way back in. It's shown once, now. Put it in your
    password manager or print it.
  </p>

  <p
    id="recovery-key"
    class="mt-6 rounded-xl border border-line bg-paper p-4 text-center font-mono text-lg leading-relaxed tracking-wide break-words select-all sm:text-xl"
  >
    {key}
  </p>

  <div class="mt-4 flex flex-wrap items-center gap-3">
    <span class="relative">
      <button type="button" class="btn-secondary" onclick={copy} aria-label="Copy recovery key">Copy</button>
    </span>
    <button type="button" class="btn-secondary" onclick={download}>Download as a text file</button>
    <span role="status" class="text-sm text-pine">{copyMsg}</span>
  </div>

  <label class="mt-8 flex items-start gap-3 text-sm">
    <input type="checkbox" class="mt-0.5 size-5 shrink-0 accent-pine" bind:checked={saved} />
    <span>I've saved my recovery key somewhere safe, away from this device.</span>
  </label>
  <button type="button" class="btn-primary mt-4" disabled={!saved} onclick={() => app.confirmRecoveryKeySaved()}>Continue</button>
</section>
