import { describe, expect, test } from "bun:test";
import { app } from "./index";

const env = { ALLOWED_ORIGINS: "https://lookthrough.example, http://localhost:5209", FIREBASE_PROJECT_ID: "demo-lookthrough" };
const req = (path: string, init: RequestInit = {}) => app.request(path, init, env);

describe("worker", () => {
  test("health works without an Origin (curl, uptime checks)", async () => {
    const r = await req("/health");
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(r.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
  test("allowed origin gets CORS headers", async () => {
    const r = await req("/health", { headers: { Origin: "https://lookthrough.example" } });
    expect(r.headers.get("Access-Control-Allow-Origin")).toBe("https://lookthrough.example");
    expect(r.headers.get("Cache-Control")).toBe("no-store");
  });
  test("foreign origin is refused", async () => {
    const r = await req("/health", { headers: { Origin: "https://evil.example" } });
    expect(r.status).toBe(403);
    expect(r.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
  test("preflight from an allowed origin", async () => {
    const r = await req("/health", { method: "OPTIONS", headers: { Origin: "http://localhost:5209" } });
    expect(r.status).toBe(204);
    expect(r.headers.get("Access-Control-Allow-Methods")).toContain("POST");
  });
  test("unknown routes 404 without detail", async () => {
    const r = await req("/plaid/anything", { headers: { Origin: "http://localhost:5209" } });
    expect(r.status).toBe(404);
  });
});
