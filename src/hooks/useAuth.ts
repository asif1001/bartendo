import { useCallback, useEffect, useState } from 'react';
import {
  OAuthProvider,
  createUserWithEmailAndPassword,
  deleteUser,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile,
} from 'firebase/auth';
import { auth, isFirebaseConfigured } from '../services/firebase';
import { deleteUserCloudData } from '../services/cloud';

export interface AppUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  isLocal: boolean;
}

const LOCAL_USER: AppUser = { uid: 'local', email: null, displayName: 'Local', isLocal: true };

function authErrorMessage(error: unknown): string {
  const code = (error as { code?: string })?.code ?? '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email or password.';
    case 'auth/invalid-email':
      return 'That email address is not valid.';
    case 'auth/email-already-in-use':
      return 'An account with that email already exists — sign in instead.';
    case 'auth/weak-password':
      return 'Password should be at least 6 characters.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please try again later.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Sign-in window was closed.';
    case 'auth/operation-not-allowed':
      return 'This sign-in method is not enabled in Firebase Authentication.';
    case 'auth/requires-recent-login':
      return 'Please sign in again before deleting your account.';
    default:
      return (error as Error)?.message ?? 'Something went wrong. Please try again.';
  }
}

export function useAuth() {
  const [user, setUser] = useState<AppUser | null>(isFirebaseConfigured ? null : LOCAL_USER);
  const [loading, setLoading] = useState(isFirebaseConfigured);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isFirebaseConfigured || !auth) return;
    return onAuthStateChanged(auth, (fbUser) => {
      setUser(
        fbUser
          ? {
              uid: fbUser.uid,
              email: fbUser.email,
              displayName: fbUser.displayName,
              isLocal: false,
            }
          : null,
      );
      setLoading(false);
    });
  }, []);

  const run = useCallback(async <T,>(action: () => Promise<T>): Promise<T | null> => {
    setError(null);
    try {
      return await action();
    } catch (e) {
      setError(authErrorMessage(e));
      return null;
    }
  }, []);

  const signIn = useCallback(
    (email: string, password: string) =>
      run(async () => {
        if (!auth) throw new Error('Firebase is not configured.');
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }),
    [run],
  );

  const signUp = useCallback(
    (email: string, password: string, name: string) =>
      run(async () => {
        if (!auth) throw new Error('Firebase is not configured.');
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        if (name.trim()) await updateProfile(cred.user, { displayName: name.trim() });
      }),
    [run],
  );

  const signInApple = useCallback(
    () =>
      run(async () => {
        if (!auth) throw new Error('Firebase is not configured.');
        const provider = new OAuthProvider('apple.com');
        provider.addScope('email');
        provider.addScope('name');
        await signInWithPopup(auth, provider);
      }),
    [run],
  );

  const resetPassword = useCallback(
    (email: string) =>
      run(async () => {
        if (!auth) throw new Error('Firebase is not configured.');
        await sendPasswordResetEmail(auth, email.trim());
      }),
    [run],
  );

  const signOut = useCallback(async () => {
    if (!isFirebaseConfigured || !auth) return;
    await firebaseSignOut(auth);
  }, []);

  const deleteAccount = useCallback(
    () =>
      run(async () => {
        if (!auth?.currentUser) throw new Error('Not signed in.');
        const uid = auth.currentUser.uid;
        await deleteUserCloudData(uid);
        await deleteUser(auth.currentUser);
      }),
    [run],
  );

  return {
    user,
    loading,
    error,
    clearError: () => setError(null),
    configured: isFirebaseConfigured,
    signIn,
    signUp,
    signInApple,
    resetPassword,
    signOut,
    deleteAccount,
  };
}
