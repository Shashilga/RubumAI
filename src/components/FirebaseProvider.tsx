import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  authFetch,
  clearCachedDriveAccessToken,
  db,
  getCachedDriveAccessToken,
  handleFirestoreError,
  logOut,
  OperationType,
  signInWithGoogle,
  testConnection,
} from '../lib/firebase';
import type { BriefingTrack } from '../types';
import { sanitizeDocumentId } from '../utils/briefingMath';

interface FirebaseContextValue {
  user: User | null;
  authReady: boolean;
  authError: string | null;
  driveAccessToken: string | null;
  signIn: () => Promise<string | null>;
  connectGoogleDrive: () => Promise<string | null>;
  signOutUser: () => Promise<void>;
  clearAuthError: () => void;
  syncBriefingToCloud: (track: BriefingTrack) => Promise<void>;
  deleteBriefingFromCloud: (trackId: string) => Promise<void>;
  loadCloudBriefings: () => Promise<BriefingTrack[]>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

export function FirebaseProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [driveAccessToken, setDriveAccessToken] = useState<string | null>(() =>
    getCachedDriveAccessToken()
  );
  const profileSyncPromiseRef = useRef<Promise<void> | null>(null);

  useEffect(() => {
    void testConnection();
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);

      if (!nextUser) {
        profileSyncPromiseRef.current = null;
        clearCachedDriveAccessToken();
        setDriveAccessToken(null);
        return;
      }

      setDriveAccessToken(getCachedDriveAccessToken());

      const userPath = `users/${nextUser.uid}`;
      const syncPromise = (async () => {
        const userRef = doc(db, 'users', nextUser.uid);
        let snap;
        try {
          snap = await getDoc(userRef);
        } catch (err) {
          console.warn('Could not read user profile document:', err);
          if (err instanceof Error && err.message.includes('Missing or insufficient permissions')) {
            handleFirestoreError(err, OperationType.GET, userPath);
          }
          return;
        }

        const email = (nextUser.email ?? `${nextUser.uid}@users.local`).slice(0, 254);
        const displayName = (nextUser.displayName ?? '').slice(0, 120);

        try {
          if (!snap.exists()) {
            await setDoc(userRef, {
              uid: nextUser.uid,
              email,
              displayName,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else {
            await updateDoc(userRef, {
              email,
              displayName,
              updatedAt: serverTimestamp(),
            });
          }
        } catch (err) {
          console.warn('Could not sync user profile document:', err);
          if (err instanceof Error && err.message.includes('Missing or insufficient permissions')) {
            handleFirestoreError(err, OperationType.WRITE, userPath);
          }
        }
      })();

      profileSyncPromiseRef.current = syncPromise;
      void syncPromise.catch(() => {
        // Error already logged by handleFirestoreError
      });
    });

    return () => unsubscribe();
  }, []);

  const signIn = useCallback(async (): Promise<string | null> => {
    setAuthError(null);
    try {
      const { accessToken } = await signInWithGoogle();
      setDriveAccessToken(accessToken);
      return accessToken;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in could not be completed.';
      setAuthError(msg);
      return null;
    }
  }, []);

  const connectGoogleDrive = useCallback(async (): Promise<string | null> => {
    return signIn();
  }, [signIn]);

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    try {
      await logOut();
      setDriveAccessToken(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-out failed.';
      setAuthError(msg);
    }
  }, []);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const syncBriefingToCloud = useCallback(
    async (track: BriefingTrack) => {
      if (!authReady || !user) return;
      if (profileSyncPromiseRef.current) {
        await profileSyncPromiseRef.current.catch(() => undefined);
      }

      const safeId = sanitizeDocumentId(track.id);
      const docPath = `users/${user.uid}/briefings/${safeId}`;
      const ref = doc(db, 'users', user.uid, 'briefings', safeId);

      let existingSnap;
      try {
        existingSnap = await getDoc(ref);
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, docPath);
      }

      try {
        const boundedChapters = track.chapters.slice(0, 20).map((ch) => ({
          id: ch.id.slice(0, 80),
          title: ch.title.slice(0, 120),
          narrationText: ch.narrationText.slice(0, 8000),
          estimatedSeconds: Math.max(5, Math.round(ch.estimatedSeconds)),
          ...(ch.dialogue ? { dialogue: ch.dialogue.slice(0, 16) } : {}),
        }));
        if (boundedChapters.length === 0) return;

        const payloadBase: Record<string, unknown> = {
          ownerId: user.uid,
          title: track.title.trim().slice(0, 160) || 'Commute Briefing',
          summary: track.summary.trim().slice(0, 1000) || 'Commute audio briefing.',
          sourceCategory: track.sourceCategory.trim().slice(0, 80) || 'Briefing',
          sourceWordCount: Math.min(500000, Math.max(0, Math.round(track.sourceWordCount || 0))),
          format: track.format,
          voice: track.voice,
          played: Boolean(track.played),
          chapters: boundedChapters,
          updatedAt: serverTimestamp(),
        };

        if (typeof track.priorityScore === 'number' && Number.isFinite(track.priorityScore)) {
          payloadBase.priorityScore = Math.max(0, Math.min(1, track.priorityScore));
        }
        if (typeof track.priorityCategory === 'string' && track.priorityCategory.trim()) {
          payloadBase.priorityCategory = track.priorityCategory.trim().slice(0, 80);
        }

        if (!existingSnap.exists()) {
          await setDoc(ref, {
            ...payloadBase,
            createdAt: serverTimestamp(),
          });
        } else {
          const updateFields = { ...payloadBase };
          delete updateFields.ownerId;
          await updateDoc(ref, updateFields);
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, docPath);
      }

      try {
        await authFetch('/api/sql/briefings', {
          method: 'POST',
          body: JSON.stringify({
            clientTrackId: safeId,
            title: track.title,
            summary: track.summary,
            sourceCategory: track.sourceCategory,
            format: track.format,
            voice: track.voice,
            sourceWordCount: track.sourceWordCount,
            played: track.played,
            priorityScore: track.priorityScore,
            priorityCategory: track.priorityCategory,
          }),
        });
      } catch (err) {
        console.warn('Cloud SQL briefing mirror skipped:', err);
      }
    },
    [authReady, user]
  );

  const deleteBriefingFromCloud = useCallback(
    async (trackId: string) => {
      if (!authReady || !user) return;
      const safeId = sanitizeDocumentId(trackId);
      const docPath = `users/${user.uid}/briefings/${safeId}`;
      try {
        await deleteDoc(doc(db, 'users', user.uid, 'briefings', safeId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, docPath);
      }

      try {
        await authFetch(`/api/sql/briefings/${encodeURIComponent(safeId)}`, {
          method: 'DELETE',
        });
      } catch (err) {
        console.warn('Cloud SQL briefing delete skipped:', err);
      }
    },
    [authReady, user]
  );

  const loadCloudBriefings = useCallback(async (): Promise<BriefingTrack[]> => {
    if (!authReady || !user) return [];
    const colPath = `users/${user.uid}/briefings`;
    try {
      const q = query(
        collection(db, 'users', user.uid, 'briefings'),
        where('ownerId', '==', user.uid),
        limit(50)
      );
      const snap = await getDocs(q);
      const loaded: BriefingTrack[] = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        if (Array.isArray(d.chapters) && d.chapters.length > 0) {
          loaded.push({
            id: docSnap.id,
            title: String(d.title ?? 'Untitled Briefing'),
            summary: String(d.summary ?? ''),
            sourceCategory: String(d.sourceCategory ?? 'Briefing'),
            sourceWordCount: Number(d.sourceWordCount ?? 0),
            format: d.format === 'podcast' || d.format === 'verbatim' ? d.format : 'digest',
            voice: d.voice ?? 'Kore',
            createdAt:
              typeof d.createdAt?.toDate === 'function'
                ? d.createdAt.toDate().toISOString()
                : new Date().toISOString(),
            chapters: d.chapters,
            played: Boolean(d.played),
            priorityScore: typeof d.priorityScore === 'number' ? d.priorityScore : undefined,
            priorityCategory: typeof d.priorityCategory === 'string' ? d.priorityCategory : undefined,
          });
        }
      });
      return loaded;
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, colPath);
    }
  }, [authReady, user]);

  return (
    <FirebaseContext.Provider
      value={{
        user,
        authReady,
        authError,
        driveAccessToken,
        signIn,
        connectGoogleDrive,
        signOutUser,
        clearAuthError,
        syncBriefingToCloud,
        deleteBriefingFromCloud,
        loadCloudBriefings,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
}

export function useFirebase() {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useFirebase must be used inside FirebaseProvider');
  }
  return ctx;
}
