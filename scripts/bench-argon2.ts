import { bench } from "./bench/argon2-bench";

console.log(`Argon2id via hash-wasm in Bun ${Bun.version} (${process.arch})`);
await bench(3);
