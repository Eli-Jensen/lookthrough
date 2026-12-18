<script lang="ts">
import { app } from "./lib/app.svelte";
import { usingEmulators } from "./lib/firebase";
import Create from "./ui/Create.svelte";
import Home from "./ui/home/Home.svelte";
import Migrate from "./ui/Migrate.svelte";
import Private from "./ui/Private.svelte";
import Recover from "./ui/Recover.svelte";
import RecoveryKey from "./ui/RecoveryKey.svelte";
import Unlock from "./ui/Unlock.svelte";
import Welcome from "./ui/Welcome.svelte";
</script>

<div class="mx-auto flex min-h-dvh flex-col px-4 pb-10 sm:px-6 {app.phase === 'home' ? 'max-w-5xl' : 'max-w-3xl'}">
  <header class="flex min-h-16 items-center justify-between gap-3 py-3">
    <span class="flex items-center gap-2 font-serif text-xl font-semibold text-pine">
      <img src="/favicon.svg" alt="" width="28" height="28" />
      lookthrough
    </span>
    {#if app.mode}
      <div class="flex items-center gap-2 text-sm">
        <span class="hidden text-muted sm:inline">
          {app.mode === "guest" ? "Guest · this browser only" : app.email}
        </span>
        <!-- Hidden while the one-time recovery key is on screen: leaving now would lose it. -->
        {#if app.phase !== "recovery-key"}
          {#if app.secure}
            <button type="button" class="btn-secondary min-h-10 px-3" onclick={() => app.lock()}>Lock</button>
          {/if}
          <button type="button" class="btn-secondary min-h-10 px-3" onclick={() => app.signOut()}>
            {app.mode === "guest" ? "Leave guest mode" : "Sign out"}
          </button>
        {/if}
      </div>
    {/if}
  </header>

  {#if usingEmulators}
    <p class="mb-4 rounded-xl bg-amber-bg px-4 py-2 text-sm text-amber">
      Local emulator mode: sign-in and storage are fake and stay on this computer.
    </p>
  {/if}

  <!-- Persistent live regions: their text changes, they don't come and go. -->
  <div role="alert" class="empty:hidden mb-4 rounded-xl bg-danger-bg px-4 py-3 text-danger">{app.error}</div>
  <div role="status" class="empty:hidden mb-4 rounded-xl bg-mint px-4 py-3 text-pine">{app.notice}</div>

  <main class="flex-1">
    {#if app.phase === "loading"}
      <p class="hint py-16 text-center">Loading…</p>
    {:else if app.phase === "welcome"}
      <Welcome />
    {:else if app.phase === "create"}
      <Create />
    {:else if app.phase === "recovery-key"}
      <RecoveryKey />
    {:else if app.phase === "unlock"}
      <Unlock />
    {:else if app.phase === "recover"}
      <Recover />
    {:else if app.phase === "migrate"}
      <Migrate />
    {:else if app.phase === "private"}
      <Private />
    {:else if app.phase === "home"}
      <Home />
    {/if}
  </main>

  <footer class="hint mt-10 text-center">
    Open source ·
    <a class="underline underline-offset-4" href="https://github.com/Eli-Jensen/lookthrough" rel="noopener">GitHub</a>
  </footer>
</div>
