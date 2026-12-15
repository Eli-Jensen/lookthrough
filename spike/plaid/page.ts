// Browser side of the local Plaid spike. Talks only to this local server and Plaid Link.

declare const Plaid: {
  create(opts: {
    token: string;
    onSuccess: (public_token: string, meta: { institution?: { name?: string } | null }) => void;
    onExit: (err: { error_code?: string; display_message?: string; error_message?: string } | null) => void;
  }): { open(): void };
};

type Env = "sandbox" | "production";
type Mode = "investments" | "bank";
type Status = {
  hasClientId: boolean;
  sandbox: EnvStatus;
  production: EnvStatus;
};
type EnvStatus = {
  hasSecret: boolean;
  itemsCreated: number;
  items: { item_id: string; institution: string; mode: Mode; created_at: string }[];
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const env = (): Env => (document.querySelector<HTMLInputElement>('input[name="env"]:checked')!.value as Env) ?? "sandbox";
const TRIAL_CAP = 10;

async function call<T>(path: string, body?: unknown, method = body === undefined ? "GET" : "POST"): Promise<T> {
  $("err").textContent = "";
  const res = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  if (!res.ok) {
    $("err").textContent = `${json.error}${json.detail ? `\n${JSON.stringify(json.detail, null, 2)}` : ""}`;
    throw new Error(json.error);
  }
  return json as T;
}

function render(s: Status) {
  const e = s[env()];
  $("keystate").textContent =
    `Saved: Client ID ${s.hasClientId ? "✓" : "✗"} · Sandbox secret ${s.sandbox.hasSecret ? "✓" : "✗"} · Production secret ${s.production.hasSecret ? "✓" : "✗"}`;
  $("slots").textContent =
    env() === "production"
      ? `Production connections created: ${e.itemsCreated} / ${TRIAL_CAP} (Trial cap; removing one does NOT give the slot back)`
      : `Sandbox connections: ${e.items.length} (unlimited)`;
  $("quick").hidden = env() !== "sandbox";
  const ul = $("items");
  ul.replaceChildren(
    ...e.items.map((it) => {
      const li = document.createElement("li");
      li.textContent = `${it.institution} (${it.mode}) — linked ${it.created_at.slice(0, 10)} `;
      const fix = document.createElement("button");
      fix.className = "quiet";
      fix.textContent = "Reconnect (no new slot)";
      fix.onclick = () => openLink(it.mode, it.item_id);
      li.append(fix);
      return li;
    }),
  );
}

async function refresh() {
  render(await call<Status>("/api/status"));
}

async function openLink(mode: Mode, item_id?: string) {
  const e = env();
  if (e === "production" && !item_id) {
    const s = await call<Status>("/api/status");
    const left = TRIAL_CAP - s.production.itemsCreated;
    if (
      !confirm(
        `This uses 1 of your ${TRIAL_CAP} free Plaid connections (${left} left), and removing it later won't give it back.\n\nOne login covers every account at that institution. Continue?`,
      )
    )
      return;
  }
  const { link_token } = await call<{ link_token: string }>("/api/link-token", { env: e, mode, item_id });
  Plaid.create({
    token: link_token,
    onSuccess: async (public_token, meta) => {
      if (item_id) {
        $("syncstate").textContent = "Reconnected.";
        return refresh();
      }
      render(await call<Status>("/api/exchange", { env: e, mode, public_token, institution: meta.institution?.name ?? "?" }));
    },
    onExit: (err) => {
      if (err) $("err").textContent = `Plaid Link exited: ${err.error_code ?? ""} ${err.display_message ?? err.error_message ?? ""}`;
    },
  }).open();
}

type Row = Record<string, string | number | boolean | null | object>;

function table(rows: Row[]) {
  const cols = ["institution", "account", "ticker", "name", "cusip", "type", "subtype", "is_cash_equivalent", "quantity", "value"];
  const t = $("rows");
  const head = document.createElement("tr");
  for (const c of cols) {
    const th = document.createElement("th");
    th.textContent = c;
    head.append(th);
  }
  const body = rows.map((r) => {
    const tr = document.createElement("tr");
    if (r.account === "ERROR" || /SHLD/i.test(String(r.ticker ?? ""))) tr.className = "flag";
    for (const c of cols) {
      const td = document.createElement("td");
      let v = r[c];
      if (r.account === "ERROR" && c === "name") v = `${r.name}: ${JSON.stringify(r.detail)}`;
      if (typeof v === "number") {
        td.className = "num";
        v = c === "value" ? v.toLocaleString(undefined, { style: "currency", currency: "USD" }) : v.toLocaleString();
      }
      td.textContent = v === null || v === undefined ? "" : String(v);
      tr.append(td);
    }
    return tr;
  });
  t.replaceChildren(head, ...body);
}

$("keys").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const form = ev.target as HTMLFormElement;
  const fd = new FormData(form);
  render(await call<Status>("/api/keys", Object.fromEntries(fd)));
  form.reset();
});
$("forget").onclick = async () => {
  if (confirm("Remove the saved Client ID and secrets from the Keychain? (Linked connections stay.)"))
    render(await call<Status>("/api/keys", {}, "DELETE"));
};
for (const r of document.querySelectorAll<HTMLInputElement>('input[name="env"]')) r.onchange = refresh;
$("link-inv").onclick = () => openLink("investments");
$("link-bank").onclick = () => openLink("bank");
$("quick").onclick = async () => render(await call<Status>("/api/sandbox-quick", { mode: "investments" }));
$("sync").onclick = async () => {
  $("syncstate").textContent = "Syncing…";
  const r = await call<{ file: string; summary: Row[] }>("/api/sync", { env: env() });
  $("syncstate").textContent =
    `${r.summary.length} rows. Full raw responses saved to ${r.file.replace(/^.*\/spike-output\//, "spike-output/")} (gitignored).`;
  table(r.summary);
};

refresh();
