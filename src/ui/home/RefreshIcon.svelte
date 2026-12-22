<script lang="ts">
let { spinning = false }: { spinning?: boolean } = $props();
</script>

<svg class={["size-4 flex-none", spinning && "animate-spin"]} viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9L13.5 5.5M13.5 2.5v3h-3" />
</svg>
