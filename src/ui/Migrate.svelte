<script lang="ts">
import { app } from "../lib/app.svelte";
</script>

<section class="card">
  <h1 class="text-3xl font-semibold">Bring your guest vault along?</h1>
  <p class="mt-2 text-muted">
    This browser has a vault you made without an account. We can move it into {app.email} as is. It stays encrypted the whole way, and you'll
    unlock it with the same passphrase and recovery key.
  </p>
  <div class="mt-6 flex flex-col gap-3 sm:flex-row">
    <button type="button" class="btn-primary" disabled={app.busy} onclick={() => app.migrateGuest()}>
      {app.busy ? "Moving…" : "Move it into my account"}
    </button>
    <button type="button" class="btn-secondary" disabled={app.busy} onclick={() => app.skipMigration()}>Start a new vault instead</button>
  </div>
  <p class="hint mt-3">If you start a new vault, the guest vault stays in this browser untouched.</p>
</section>
