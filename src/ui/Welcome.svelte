<script lang="ts">
import { app } from "../lib/app.svelte";
</script>

<section class="py-6 sm:py-12">
  <h1 class="text-4xl font-semibold text-pine sm:text-5xl">See everything you own. Only you can read it.</h1>
  <p class="mt-4 max-w-xl text-lg text-muted">
    Every holding across every account, with cash equivalents called out, history over time and how you compare. Your data is
    encrypted in your browser with a passphrase we never see.
  </p>

  <div class="mt-8 flex flex-col gap-3 sm:flex-row">
    <button type="button" class="btn-primary" disabled={app.busy} onclick={() => app.signIn()}>
      {app.busy ? "Opening Google…" : "Continue with Google"}
    </button>
    <button type="button" class="btn-secondary" disabled={app.busy} onclick={() => app.startGuest()}>
      {app.guestVaultHere ? "Unlock this browser's vault" : "Try it without an account"}
    </button>
  </div>
  <p class="hint mt-3 max-w-xl">
    {app.guestVaultHere
      ? "You have a guest vault in this browser. Sign in with Google to move it into an account, or keep using it here."
      : "Without an account, your encrypted vault stays in this browser only. You can move it into an account later."}
  </p>

  <ul class="mt-12 grid gap-4 sm:grid-cols-3">
    <li class="card p-5!">
      <h2 class="text-lg font-semibold">Encrypted before it leaves</h2>
      <p class="hint mt-1">AES-256-GCM with a key only your passphrase or recovery key can unwrap.</p>
    </li>
    <li class="card p-5!">
      <h2 class="text-lg font-semibold">Post-quantum safe</h2>
      <p class="hint mt-1">Stored data uses symmetric crypto only, so a future quantum computer can't unlock it.</p>
    </li>
    <li class="card p-5!">
      <h2 class="text-lg font-semibold">Google is just the login</h2>
      <p class="hint mt-1">Signing in tells us who you are. It can't decrypt anything.</p>
    </li>
  </ul>
</section>
