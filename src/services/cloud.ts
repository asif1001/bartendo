/** Firebase cloud helpers (Firestore + Storage). All functions no-op / return
 * null gracefully when Firebase is not configured or the network is offline. */
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
  type DocumentData,
} from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { db, isFirebaseConfigured, storage } from './firebase';
import { dropQueuedWrite, enqueueWrite, loadQueue, saveQueue } from './localStore';

export interface CloudResult<T> {
  ok: boolean;
  data?: T;
}

function toArray<T>(snap: { docs: Array<{ id: string; data(): DocumentData }> }): T[] {
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as T);
}

export async function fetchCollection<T>(path: string): Promise<CloudResult<T[]>> {
  if (!isFirebaseConfigured || !db) return { ok: false };
  try {
    const snap = await getDocs(collection(db, path));
    return { ok: true, data: toArray<T>(snap) };
  } catch {
    return { ok: false };
  }
}

export async function fetchDocument<T>(path: string): Promise<CloudResult<T>> {
  if (!isFirebaseConfigured || !db) return { ok: false };
  try {
    const snap = await getDoc(doc(db, path));
    if (!snap.exists()) return { ok: true };
    return { ok: true, data: snap.data() as T };
  } catch {
    return { ok: false };
  }
}

/** Write-through to Firestore; on failure queue for retry once online. */
export function writeCloud(path: string, docId: string, data: Record<string, unknown> | null): void {
  if (!isFirebaseConfigured || !db) return;
  const firestore = db;
  const run = async () => {
    try {
      if (data === null) await deleteDoc(doc(firestore, path, docId));
      // Firestore rejects undefined values; JSON drops them.
      else await setDoc(doc(firestore, path, docId), JSON.parse(JSON.stringify(data)), { merge: true });
      return true;
    } catch {
      return false;
    }
  };
  void run().then((ok) => {
    if (ok) dropQueuedWrite(path, docId);
    else enqueueWrite({ path, docId, data });
  });
}

export async function flushQueue(): Promise<void> {
  if (!isFirebaseConfigured || !db) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const queue = loadQueue();
  if (queue.length === 0) return;
  const remaining = [];
  for (const entry of queue) {
    try {
      if (entry.data === null) await deleteDoc(doc(db, entry.path, entry.docId));
      else await setDoc(doc(db, entry.path, entry.docId), entry.data, { merge: true });
    } catch {
      remaining.push(entry);
    }
  }
  saveQueue(remaining);
}

/** Upload a data-URL image to the user's private Storage folder. */
export async function uploadUserImage(path: string, dataUrl: string): Promise<string | null> {
  if (!isFirebaseConfigured || !storage) return null;
  try {
    const response = await fetch(dataUrl);
    const blob = await response.blob();
    const objectRef = ref(storage, path);
    await uploadBytes(objectRef, blob, { contentType: blob.type || 'image/jpeg' });
    return await getDownloadURL(objectRef);
  } catch {
    return null;
  }
}

/** Upload a shared recipe cover to the community Storage folder. */
export async function uploadCommunityImage(
  uid: string,
  recipeId: string,
  source: string,
): Promise<string | null> {
  if (!isFirebaseConfigured || !storage) return null;
  try {
    const response = await fetch(source);
    const blob = await response.blob();
    const objectRef = ref(storage, `community/${uid}/${recipeId}/cover.jpg`);
    await uploadBytes(objectRef, blob, { contentType: blob.type || 'image/jpeg' });
    return await getDownloadURL(objectRef);
  } catch {
    return null;
  }
}

export async function deleteUserImage(path: string): Promise<void> {
  if (!isFirebaseConfigured || !storage) return;
  try {
    await deleteObject(ref(storage, path));
  } catch {
    /* already gone / offline */
  }
}

/**
 * Take a shared recipe out of the community list. Projects that still run the
 * older security rules refuse the delete, so fall back to deactivating it.
 */
export async function removeCommunityRecipe(uid: string, recipeId: string): Promise<boolean> {
  if (!isFirebaseConfigured || !db) return false;
  const target = doc(db, 'communityRecipes', recipeId);
  try {
    await deleteDoc(target);
  } catch {
    try {
      await setDoc(target, { isActive: false, ownerUid: uid }, { merge: true });
    } catch {
      return false;
    }
  }
  await deleteUserImage(`community/${uid}/${recipeId}/cover.jpg`);
  return true;
}

const USER_SUBCOLLECTIONS = [
  'recipes',
  'ingredients',
  'favourites',
  'history',
  'pumps',
  'preferences',
  'shelfProfiles',
];

/** Account deletion: remove all private Firestore documents for a user. */
export async function deleteUserCloudData(uid: string): Promise<void> {
  if (!isFirebaseConfigured || !db) return;
  const firestore = db;
  const deleteCollection = async (path: string) => {
    try {
      const snap = await getDocs(collection(firestore, path));
      await Promise.all(snap.docs.map((d) => deleteDoc(d.ref)));
    } catch {
      /* best effort */
    }
  };
  for (const sub of USER_SUBCOLLECTIONS) {
    await deleteCollection(`users/${uid}/${sub}`);
  }
  try {
    const devices = await getDocs(collection(firestore, `users/${uid}/devices`));
    for (const device of devices.docs) {
      await deleteCollection(`users/${uid}/devices/${device.id}/pumps`);
      await deleteDoc(device.ref);
    }
  } catch {
    /* best effort */
  }
  try {
    await deleteDoc(doc(firestore, 'users', uid));
  } catch {
    /* best effort */
  }
}
