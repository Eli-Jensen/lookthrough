<script lang="ts">
import { app } from "../lib/app.svelte";
</script>

<section class="card">
  <h1 class="text-3xl font-semibold">This site is private for now</h1>
  <p class="mt-2 text-muted">
    You're signed in as {app.email}, but this copy of lookthrough only lets in the accounts its owner has added. Nothing was stored for
    your account.
  </p>
  <p class="mt-2 text-muted">
    lookthrough is open source, so you can run your own copy:
    <a class="underline underline-offset-4" href="https://github.com/Eli-Jensen/lookthrough" rel="noopener">see how on GitHub</a>.
  </p>
  <p class="hint mt-4">Use Sign out at the top to switch Google accounts.</p>
</section>
