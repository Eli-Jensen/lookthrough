// lookthrough API Worker. Holds no user state and logs nothing. Every route (Plaid relay,
// prices, later SEC filings and crowd) goes through the same origin check.
import { Hono } from "hono";
import { denied } from "./auth";
import { allowedOrigins, type Env } from "./env";
import { history } from "./history";
import { plaid } from "./plaid";
import { prices } from "./prices";

export type { Env } from "./env";

export const app = new Hono<{ Bindings: Env }>();

app.use("*", async (c, next) => {
  const origin = c.req.header("Origin");
  const ok = origin && allowedOrigins(c.env).has(origin);
  // Browsers always send Origin on cross-origin fetches; a foreign one is refused outright.
  if (origin && !ok)
    return c.json({ error: "origin not allowed" }, 403, { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  if (c.req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": origin ?? "",
        "Access-Control-Allow-Methods": "GET, POST",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Access-Control-Max-Age": "600",
        Vary: "Origin",
      },
    });
  }
  await next();
  if (ok) {
    c.header("Access-Control-Allow-Origin", origin);
    c.header("Vary", "Origin");
  }
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
});

// Everything but /health needs an allowed sign-in (see auth.ts).
app.use("*", async (c, next) => {
  if (c.req.path === "/health") return next();
  const no = await denied(c.req.header("Authorization"), c.env);
  if (no) return c.json({ error: no.error }, no.status);
  await next();
});

app.get("/health", (c) => c.json({ ok: true }));
app.route("/plaid", plaid);
app.route("/prices", prices);
app.route("/history", history);
// The owner's fund look-through file (see pipeline/funds). Behind the sign-in check above.
app.get("/funds", async (c) => {
  const body = await c.env.DATA?.get("funds");
  if (!body) return c.json({ error: "no fund data" }, 404);
  return c.body(body, 200, { "Content-Type": "application/json" });
});

app.notFound((c) => c.json({ error: "not found" }, 404));
app.onError((_err, c) => c.json({ error: "internal error" }, 500)); // never echo internals

export default app;
