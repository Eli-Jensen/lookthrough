<script lang="ts">
import { app } from "../lib/app.svelte";
</script>

<section class="card">
  <p class="text-sm font-medium tracking-wide text-pine-600 uppercase">Vault unlocked</p>
  <h1 class="mt-1 text-3xl font-semibold">Your portfolio will live here</h1>
  <p class="mt-2 text-muted">
    Accounts, holdings, cash equivalents and net worth arrive in the next milestone. Your vault is ready and everything you add will be
    encrypted on this device first.
  </p>
  <dl class="mt-6 grid gap-3 text-sm sm:grid-cols-2">
    <div class="rounded-xl bg-paper p-4">
      <dt class="text-muted">Stored</dt>
      <dd class="mt-1 font-medium">{app.mode === "guest" ? "In this browser only" : "In your account (ciphertext only)"}</dd>
    </div>
    <div class="rounded-xl bg-paper p-4">
      <dt class="text-muted">Auto-lock</dt>
      <dd class="mt-1 font-medium">After 15 minutes without activity</dd>
    </div>
  </dl>
</section>
