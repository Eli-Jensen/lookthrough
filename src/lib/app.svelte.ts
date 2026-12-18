// App-wide state: who is signed in, which store holds their vault, and whether it is unlocked.
// The decrypted data key lives only in `secure` (memory) and is dropped on lock/sign-out.

import { onAuthStateChanged, type User } from "firebase/auth";
import { copyVault, initVault, recover, type SecureStore, unlock } from "../core/store/secure";
import type { DocStore } from "../core/store/types";
import { FirestoreStore } from "../store/firestore";
import { GuestStore } from "../store/idb";
import { auth, db, signInWithGoogle, signOutOfGoogle } from "./firebase";
import { portfolio } from "./portfolio.svelte";

export type Phase =
  | "loading" // waiting for Firebase to say who is signed in
  | "welcome" // signed out, no guest session
  | "create" // no vault yet: choose a passphrase
  | "recovery-key" // vault just created: show the recovery key once
  | "unlock" // vault exists: enter passphrase
  | "recover" // forgot passphrase: recovery key + new passphrase
  | "migrate" // signed in, account empty, but this browser has a guest vault
  | "private" // signed in, but this deployment hasn't let this account in
  | "home"; // unlocked

const IDLE_LOCK_MS = 15 * 60 * 1000;

class AppState {
  phase = $state<Phase>("loading");
  mode = $state<"account" | "guest" | null>(null);
  user = $state.raw<User | null>(null);
  secure = $state.raw<SecureStore | null>(null);
  /** Shown once right after creation; cleared when the user confirms they saved it. */
  recoveryKey = $state<string | null>(null);
  busy = $state(false);
  error = $state("");
  notice = $state("");
  /** This browser already holds a guest vault (so Welcome can say "unlock" instead of "try"). */
  guestVaultHere = $state(false);

  #store: DocStore | null = null;
  #idleTimer: ReturnType<typeof setTimeout> | undefined;

  start() {
    new GuestStore()
      .getVault()
      .then((v) => (this.guestVaultHere = !!v))
      .catch(() => {});
    onAuthStateChanged(auth, (user) => void this.#onUser(user));
    for (const ev of ["pointerdown", "keydown", "visibilitychange"]) addEventListener(ev, () => this.#bumpIdle(), { passive: true });
  }

  get email() {
    return this.user?.email ?? "";
  }

  async #onUser(user: User | null) {
    this.user = user;
    if (!user) {
      if (this.mode === "account") this.#reset();
      if (this.mode !== "guest") this.phase = "welcome";
      return;
    }
    this.lock(false);
    this.mode = "account";
    this.#store = new FirestoreStore(db, user.uid);
    await this.#run(async () => {
      try {
        if (await this.#store!.getVault()) this.phase = "unlock";
        else if (await new GuestStore().getVault()) this.phase = "migrate";
        else this.phase = "create";
      } catch (e) {
        // The rules refuse accounts that aren't on this site's access list.
        if ((e as { code?: string }).code === "permission-denied") this.phase = "private";
        else throw e;
      }
    });
  }

  async signIn() {
    await this.#run(async () => {
      try {
        await signInWithGoogle();
      } catch (e) {
        const code = (e as { code?: string }).code ?? "";
        if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return;
        if (code === "auth/popup-blocked")
          throw new Error("Your browser blocked the sign-in window. Allow pop-ups for this site and try again.");
        throw e;
      }
    });
  }

  async startGuest() {
    this.mode = "guest";
    this.#store = new GuestStore();
    await this.#run(async () => {
      this.phase = (await this.#store!.getVault()) ? "unlock" : "create";
    });
  }

  async create(passphrase: string) {
    await this.#run(async () => {
      const { secure, recoveryKey } = await initVault(this.#store!, passphrase);
      this.secure = secure;
      this.recoveryKey = recoveryKey;
      if (this.mode === "guest") this.guestVaultHere = true;
      this.phase = "recovery-key";
      this.#bumpIdle();
    });
  }

  confirmRecoveryKeySaved() {
    this.recoveryKey = null;
    this.phase = "home";
  }

  async unlock(passphrase: string) {
    await this.#run(async () => {
      try {
        this.secure = await unlock(this.#store!, passphrase);
      } catch (e) {
        if (/wrong passphrase/.test((e as Error).message))
          throw new Error("That passphrase didn't unlock this vault. Check it and try again.");
        throw e;
      }
      this.phase = "home";
      this.#bumpIdle();
    });
  }

  async recover(recoveryKey: string, newPassphrase: string) {
    await this.#run(async () => {
      try {
        this.secure = await recover(this.#store!, recoveryKey, newPassphrase);
      } catch (e) {
        if (/wrong recovery key/.test((e as Error).message)) throw new Error("That recovery key doesn't belong to this vault.");
        throw e;
      }
      this.notice = "Passphrase changed. Your recovery key stays the same.";
      this.phase = "home";
      this.#bumpIdle();
    });
  }

  /** Signed-in account is empty but this browser has a guest vault: move it in (still encrypted). */
  async migrateGuest() {
    await this.#run(async () => {
      const guest = new GuestStore();
      await copyVault(guest, this.#store!);
      await guest.destroy();
      this.guestVaultHere = false;
      this.notice = "Moved this browser's vault into your account. Unlock it with the same passphrase.";
      this.phase = "unlock";
    });
  }

  skipMigration() {
    this.phase = "create";
  }

  lock(showUnlock = true) {
    this.secure = null;
    portfolio.close();
    clearTimeout(this.#idleTimer);
    if (showUnlock && this.#store) this.phase = "unlock";
  }

  async signOut() {
    this.lock(false);
    if (this.mode === "account") await signOutOfGoogle();
    this.#reset();
    this.phase = "welcome";
  }

  goto(phase: Phase) {
    this.error = "";
    this.notice = "";
    this.phase = phase;
  }

  #reset() {
    this.secure = null;
    portfolio.close();
    this.#store = null;
    this.mode = null;
    this.recoveryKey = null;
  }

  #bumpIdle() {
    if (!this.secure) return;
    clearTimeout(this.#idleTimer);
    this.#idleTimer = setTimeout(() => {
      // Never lock while the recovery key is on screen: it can't be shown again.
      if (this.phase === "recovery-key") return this.#bumpIdle();
      this.notice = "Locked after 15 minutes without activity.";
      this.lock();
    }, IDLE_LOCK_MS);
  }

  async #run(fn: () => Promise<void>) {
    this.busy = true;
    this.error = "";
    try {
      await fn();
    } catch (e) {
      this.error = (e as Error).message || String(e);
    } finally {
      this.busy = false;
    }
  }
}

export const app = new AppState();
