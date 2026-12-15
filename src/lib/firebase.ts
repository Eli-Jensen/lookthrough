// Firebase is used for two things only: Google sign-in (who you are) and Firestore
// (where your ciphertext lives). With no config set, the app talks to the local
// emulators under the "demo-lookthrough" project, which never touches the cloud.

import { initializeApp } from "firebase/app";
import { connectAuthEmulator, GoogleAuthProvider, getAuth, signInWithPopup, signOut } from "firebase/auth";
import { connectFirestoreEmulator, getFirestore } from "firebase/firestore/lite";

const env = import.meta.env;
const projectId = env.VITE_FIREBASE_PROJECT_ID || "demo-lookthrough";

export const usingEmulators = projectId.startsWith("demo-");

const app = initializeApp({
  apiKey: env.VITE_FIREBASE_API_KEY || "demo-key",
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || `${projectId}.firebaseapp.com`,
  projectId,
  appId: env.VITE_FIREBASE_APP_ID || undefined,
});

export const auth = getAuth(app);
export const db = getFirestore(app);

if (usingEmulators) {
  const host = location.hostname === "localhost" ? "localhost" : "127.0.0.1";
  connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
  connectFirestoreEmulator(db, host, 8080);
}

export async function signInWithGoogle() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  return signInWithPopup(auth, provider);
}

export const signOutOfGoogle = () => signOut(auth);
