import { bench } from "./argon2-bench";

const out = document.getElementById("out")!;
out.textContent = `${navigator.userAgent}\n\n`;
bench(3, (s) => {
  out.textContent += `${s}\n`;
}).then((rows) => {
  out.textContent += "\ndone";
  (window as unknown as { benchRows: unknown }).benchRows = rows;
});
