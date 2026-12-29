import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDocFromServer,
  setDoc,
  getDoc,
  serverTimestamp,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Firebase Firestore configuration check failed: client is offline.');
    }
    return false;
  }
}

export async function syncUserPreferencesToFirestore(
  language: 'ar' | 'en',
  timezone: 'Africa/Cairo' | 'Asia/Dubai',
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  const prefPath = `userPreferences/${user.uid}`;
  try {
    await setDoc(
      doc(db, 'userPreferences', user.uid),
      {
        ownerId: user.uid,
        language,
        timezone,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, prefPath);
  }
}

export async function loadUserPreferencesFromFirestore(): Promise<{
  language?: 'ar' | 'en';
  timezone?: 'Africa/Cairo' | 'Asia/Dubai';
} | null> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return null;
  const prefPath = `userPreferences/${user.uid}`;
  try {
    const snap = await getDoc(doc(db, 'userPreferences', user.uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      language: data.language === 'en' ? 'en' : 'ar',
      timezone: data.timezone === 'Asia/Dubai' ? 'Asia/Dubai' : 'Africa/Cairo',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, prefPath);
  }
}

export { signInWithPopup, signOut, onAuthStateChanged, type FirebaseUser };
