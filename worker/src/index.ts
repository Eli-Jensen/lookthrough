// lookthrough API Worker. Holds no state and logs nothing. Every route added later
// (Plaid relay, prices, SEC filings, crowd) goes through the same origin check.
import { Hono } from "hono";

export type Env = { ALLOWED_ORIGINS: string };

export const app = new Hono<{ Bindings: Env }>();

const allowed = (env: Env) =>
  new Set(
    env.ALLOWED_ORIGINS.split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );

app.use("*", async (c, next) => {
  const origin = c.req.header("Origin");
  const ok = origin && allowed(c.env).has(origin);
  // Browsers always send Origin on cross-origin fetches; a foreign one is refused outright.
  if (origin && !ok) return c.json({ error: "origin not allowed" }, 403);
  if (c.req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": origin ?? "",
        "Access-Control-Allow-Methods": "GET, POST",
        "Access-Control-Allow-Headers": "Content-Type",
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

app.get("/health", (c) => c.json({ ok: true }));

app.notFound((c) => c.json({ error: "not found" }, 404));
app.onError((_err, c) => c.json({ error: "internal error" }, 500)); // never echo internals

export default app;
