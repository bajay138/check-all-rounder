import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import type { ConnectorServerType, ConnectorType } from './types/telemetry';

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

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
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
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

// Blueprint-synchronized constants (firebase-blueprint.json)
const VALID_ID_RE = /^[a-zA-Z0-9_\-]+$/;
const ALLOWED_CONNECTOR_MODES = ['api_poll', 'ws_client', 'mqtt', 'website', 'github'] as const;
const ALLOWED_SERVER_TYPES: readonly ConnectorServerType[] = [
  'web_server',
  'app_server',
  'database_server',
  'file_server',
  'mail_server',
  'dns_server',
  'ftp_server',
  'proxy_server',
  'game_server',
  'cloud_server',
  'dhcp_server',
  'print_server',
];

export type CloudConnectorMode = (typeof ALLOWED_CONNECTOR_MODES)[number];

export interface SavedConnectorPreset {
  id: string;
  ownerId: string;
  name: string;
  mode: CloudConnectorMode;
  serverType: ConnectorServerType;
  endpoint: string;
  topic: string;
  defaultNodeId: string;
  intervalMs: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface SavedInvestigationSnapshot {
  id: string;
  ownerId: string;
  sourceLabel: string;
  rootCause: string;
  status: 'nominal' | 'warning' | 'critical';
  severity: 'nominal' | 'medium' | 'high' | 'critical';
  confidence: number;
  anomalyCount: number;
  windowSize: number;
  summary: string;
  createdAt?: string;
}

function makeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`.replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 64);
}

function sanitizeString(raw: string, maxLen: number, fallback = ''): string {
  const clean = String(raw ?? '').trim().slice(0, maxLen);
  return clean || fallback;
}

function formatTs(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  return '';
}

export async function signInWithGooglePopup(): Promise<User> {
  const cred = await signInWithPopup(auth, googleProvider);
  await syncUserProfile(cred.user);
  return cred.user;
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

export async function syncUserProfile(user: User): Promise<void> {
  if (!user.uid || !VALID_ID_RE.test(user.uid)) return;
  const profilePath = `users/${user.uid}`;
  const displayName = sanitizeString(user.displayName || user.email?.split('@')[0] || 'Workspace User', 80, 'Workspace User');
  const photoUrl = user.photoURL ? sanitizeString(user.photoURL, 500) : '';

  try {
    const profileRef = doc(db, 'users', user.uid);
    const snap = await getDoc(profileRef);
    if (!snap.exists()) {
      const payload: Record<string, unknown> = {
        ownerId: user.uid,
        displayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (photoUrl) payload.photoUrl = photoUrl;
      await setDoc(profileRef, payload);
    } else {
      const updatePayload: Record<string, unknown> = {
        displayName,
        updatedAt: serverTimestamp(),
      };
      if (photoUrl) updatePayload.photoUrl = photoUrl;
      await updateDoc(profileRef, updatePayload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, profilePath);
  }

  // Isolate PII (email) in /users/{uid}/private/account
  if (user.email) {
    const privatePath = `users/${user.uid}/private/account`;
    const email = sanitizeString(user.email, 160);
    if (email.length >= 3) {
      try {
        const privRef = doc(db, 'users', user.uid, 'private', 'account');
        const privSnap = await getDoc(privRef);
        if (!privSnap.exists()) {
          await setDoc(privRef, {
            ownerId: user.uid,
            email,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else if (privSnap.data()?.email !== email) {
          await updateDoc(privRef, {
            email,
            updatedAt: serverTimestamp(),
          });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, privatePath);
      }
    }
  }
}

export async function listConnectorPresets(uid: string): Promise<SavedConnectorPreset[]> {
  const path = `users/${uid}/connectors`;
  try {
    const q = query(
      collection(db, 'users', uid, 'connectors'),
      where('ownerId', '==', uid),
      limit(25)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId || uid),
        name: String(data.name || 'Saved Connector'),
        mode: (ALLOWED_CONNECTOR_MODES.includes(data.mode) ? data.mode : 'api_poll') as CloudConnectorMode,
        serverType: (ALLOWED_SERVER_TYPES.includes(data.serverType) ? data.serverType : 'web_server') as ConnectorServerType,
        endpoint: String(data.endpoint || ''),
        topic: String(data.topic || ''),
        defaultNodeId: String(data.defaultNodeId || 'web-server-01'),
        intervalMs: Number(data.intervalMs || 5000),
        createdAt: formatTs(data.createdAt),
        updatedAt: formatTs(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveConnectorPreset(
  uid: string,
  input: {
    name: string;
    mode: CloudConnectorMode;
    serverType: ConnectorServerType;
    endpoint: string;
    topic?: string;
    defaultNodeId?: string;
    intervalMs?: number;
  }
): Promise<SavedConnectorPreset> {
  const id = makeDocId('conn');
  const path = `users/${uid}/connectors/${id}`;
  const mode = ALLOWED_CONNECTOR_MODES.includes(input.mode) ? input.mode : 'api_poll';
  const serverType = ALLOWED_SERVER_TYPES.includes(input.serverType)
    ? input.serverType
    : 'web_server';
  const name = sanitizeString(input.name, 80, 'Saved Server');
  const endpoint = sanitizeString(input.endpoint, 300);
  if (!endpoint) throw new Error('Server URL / endpoint is required.');
  const topic = sanitizeString(input.topic || '', 200);
  const defaultNodeId = sanitizeString(input.defaultNodeId || 'web-server-01', 64, 'web-server-01');
  const intervalMs = Math.max(2000, Math.min(300000, Math.round(Number(input.intervalMs) || 5000)));

  try {
    await setDoc(doc(db, 'users', uid, 'connectors', id), {
      ownerId: uid,
      name,
      mode,
      serverType,
      endpoint,
      topic,
      defaultNodeId,
      intervalMs,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      id,
      ownerId: uid,
      name,
      mode,
      serverType,
      endpoint,
      topic,
      defaultNodeId,
      intervalMs,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteConnectorPreset(uid: string, connectorId: string): Promise<void> {
  const path = `users/${uid}/connectors/${connectorId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'connectors', connectorId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listInvestigationSnapshots(uid: string): Promise<SavedInvestigationSnapshot[]> {
  const path = `users/${uid}/snapshots`;
  try {
    const q = query(
      collection(db, 'users', uid, 'snapshots'),
      where('ownerId', '==', uid),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId || uid),
          sourceLabel: String(data.sourceLabel || 'Live Monitor'),
          rootCause: String(data.rootCause || 'Nominal'),
          status: (['nominal', 'warning', 'critical'].includes(data.status) ? data.status : 'nominal') as SavedInvestigationSnapshot['status'],
          severity: (['nominal', 'medium', 'high', 'critical'].includes(data.severity) ? data.severity : 'nominal') as SavedInvestigationSnapshot['severity'],
          confidence: Math.max(0, Math.min(1, Number(data.confidence || 0))),
          anomalyCount: Math.max(0, Math.min(10000, Math.round(Number(data.anomalyCount || 0)))),
          windowSize: Math.max(0, Math.min(10000, Math.round(Number(data.windowSize || 0)))),
          summary: String(data.summary || ''),
          createdAt: formatTs(data.createdAt),
        };
      })
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveInvestigationSnapshot(
  uid: string,
  input: {
    sourceLabel: string;
    rootCause: string;
    status: 'nominal' | 'warning' | 'critical';
    severity: 'nominal' | 'medium' | 'high' | 'critical';
    confidence: number;
    anomalyCount: number;
    windowSize: number;
    summary: string;
  }
): Promise<SavedInvestigationSnapshot> {
  const id = makeDocId('snap');
  const path = `users/${uid}/snapshots/${id}`;
  const sourceLabel = sanitizeString(input.sourceLabel, 96, 'Live Monitor');
  const rootCause = sanitizeString(input.rootCause, 120, 'Nominal');
  const status = ['nominal', 'warning', 'critical'].includes(input.status) ? input.status : 'nominal';
  const severity = ['nominal', 'medium', 'high', 'critical'].includes(input.severity) ? input.severity : 'nominal';
  const confidence = Math.max(0, Math.min(1, Number(input.confidence) || 0));
  const anomalyCount = Math.max(0, Math.min(10000, Math.round(Number(input.anomalyCount) || 0)));
  const windowSize = Math.max(0, Math.min(10000, Math.round(Number(input.windowSize) || 0)));
  const summary = sanitizeString(input.summary, 600);

  try {
    await setDoc(doc(db, 'users', uid, 'snapshots', id), {
      ownerId: uid,
      sourceLabel,
      rootCause,
      status,
      severity,
      confidence,
      anomalyCount,
      windowSize,
      summary,
      createdAt: serverTimestamp(),
    });
    return {
      id,
      ownerId: uid,
      sourceLabel,
      rootCause,
      status,
      severity,
      confidence,
      anomalyCount,
      windowSize,
      summary,
      createdAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteInvestigationSnapshot(uid: string, snapshotId: string): Promise<void> {
  const path = `users/${uid}/snapshots/${snapshotId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'snapshots', snapshotId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function isBridgeProtocol(mode: CloudConnectorMode): mode is ConnectorType {
  return mode === 'api_poll' || mode === 'ws_client' || mode === 'mqtt';
}
