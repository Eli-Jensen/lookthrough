// Svelte's {@html} renders a string as markup. Our Trusted Types policy for Svelte is a
// pass-through (it exists for the compiler's static templates), so {@html} would bypass
// Trusted Types. Ban it outright; render text, never markup built from data.
import { Glob } from "bun";

const hits: string[] = [];
for await (const file of new Glob("src/**/*.svelte").scan(".")) {
  const lines = (await Bun.file(file).text()).split("\n");
  lines.forEach((line, i) => {
    if (line.includes("{@html")) hits.push(`${file}:${i + 1}: ${line.trim()}`);
  });
}
if (hits.length) {
  console.error(`{@html} is not allowed (bypasses Trusted Types):\n${hits.join("\n")}`);
  process.exit(1);
}
console.log("raw-html check: ok");
