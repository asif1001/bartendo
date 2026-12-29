/**
 * Firebase bootstrap.
 *
 * The web config below is the public Firebase client configuration (safe to
 * ship in a web app — access is controlled by firestore.rules / storage.rules).
 * VITE_FIREBASE_* environment variables, when present, override these values
 * (useful for pointing staging builds at a different project).
 *
 * The app remains fully usable offline if Firebase is unreachable; auth/cloud
 * features simply fail gracefully.
 */
import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  indexedDBLocalPersistence,
  initializeAuth,
  type Auth,
} from 'firebase/auth';
import { Capacitor } from '@capacitor/core';
import { getFirestore, type Firestore } from 'firebase/firestore';
import { getStorage, type FirebaseStorage } from 'firebase/storage';

const env = import.meta.env as unknown as Record<string, string | undefined>;

/** Dev/test escape hatch: VITE_LOCAL_MODE=true forces offline local mode. */
const forceLocalMode = env.VITE_LOCAL_MODE === 'true';

const DEFAULT_CONFIG = {
  apiKey: 'AIzaSyABN78jpyRIi8MQa8Ekrxz6sWWNc_WRTVM',
  authDomain: 'moneta-99f82.firebaseapp.com',
  projectId: 'moneta-99f82',
  storageBucket: 'moneta-99f82.firebasestorage.app',
  messagingSenderId: '891969213359',
  appId: '1:891969213359:web:77b9470d8b14f63b96955a',
};

export const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY || DEFAULT_CONFIG.apiKey,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || DEFAULT_CONFIG.authDomain,
  projectId: env.VITE_FIREBASE_PROJECT_ID || DEFAULT_CONFIG.projectId,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET || DEFAULT_CONFIG.storageBucket,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || DEFAULT_CONFIG.messagingSenderId,
  appId: env.VITE_FIREBASE_APP_ID || DEFAULT_CONFIG.appId,
};

export const isFirebaseConfigured = !forceLocalMode && Boolean(
  firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.appId,
);

let app: FirebaseApp | null = null;
let authInstance: Auth | null = null;
let dbInstance: Firestore | null = null;
let storageInstance: FirebaseStorage | null = null;

if (isFirebaseConfigured) {
  app = initializeApp(firebaseConfig);
  // getAuth() also loads the popup helper page, which cannot load inside the phone apps
  // and can leave sign-in waiting forever on iPhone.
  authInstance = Capacitor.isNativePlatform()
    ? initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] })
    : getAuth(app);
  dbInstance = getFirestore(app);
  storageInstance = getStorage(app);
}

export const firebaseApp = app;
export const auth = authInstance;
export const db = dbInstance;
export const storage = storageInstance;
