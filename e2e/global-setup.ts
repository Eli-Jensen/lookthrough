// The Firestore rules let nobody in until the owner writes config/access. Open the emulator's
// copy to every test account (the "Bearer owner" token skips rules on the emulator only).
export default async function globalSetup() {
  const url = "http://127.0.0.1:8080/v1/projects/demo-lookthrough/databases/(default)/documents/config/access";
  const res = await fetch(url, {
    method: "PATCH",
    headers: { Authorization: "Bearer owner", "Content-Type": "application/json" },
    body: JSON.stringify({ fields: { everyone: { booleanValue: true } } }),
  });
  if (!res.ok) throw new Error(`couldn't open the emulator's access list (${res.status}); are the emulators running?`);
}
