import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDocFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  collection,
  query,
  where,
  limit,
  serverTimestamp,
  type Timestamp,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { HostScreeningSummary, RoomStatus } from '../shared/types';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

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
  path: string | null,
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

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Firebase client is offline. Verify configuration.');
      return false;
    }
    return true;
  }
}

export async function signInHostWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  const user = result.user;
  await syncHostProfile(user);
  return user;
}

export async function signOutHost(): Promise<void> {
  await firebaseSignOut(auth);
}

export async function syncHostProfile(user: User): Promise<void> {
  if (!user.uid || !user.email) return;
  const userRef = doc(db, 'users', user.uid);
  const displayName = (user.displayName || user.email.split('@')[0] || 'Host').slice(0, 80);
  try {
    const existing = await getDocFromServer(userRef);
    if (existing.exists()) {
      await updateDoc(userRef, {
        displayName,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(userRef, {
        uid: user.uid,
        displayName,
        email: user.email.slice(0, 160),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    // Non-blocking profile sync notice if permission/offline occurs
    console.warn('Could not sync host profile to Firestore:', error);
  }
}

function toIsoString(val: unknown): string {
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as Timestamp).toDate === 'function') {
    return (val as Timestamp).toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

export async function persistRoomToFirestore(room: {
  roomId: string;
  hostName: string;
  title: string;
  description: string;
  sourceType: 'youtube' | 'local';
  youtubeUrl?: string;
  youtubeVideoId?: string;
  localFileName?: string;
  localFileSizeLabel?: string;
  localMimeType?: string;
  visibility: 'private' | 'invite_only';
  status: RoomStatus;
  hasPassword: boolean;
  chatEnabled: boolean;
  approvedCount: number;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const path = `rooms/${room.roomId}`;
  try {
    const payload: Record<string, unknown> = {
      roomId: room.roomId,
      hostId: user.uid,
      hostName: room.hostName.slice(0, 80),
      title: room.title.slice(0, 120),
      description: (room.description || '').slice(0, 600),
      sourceType: room.sourceType,
      visibility: room.visibility,
      status: room.status,
      hasPassword: Boolean(room.hasPassword),
      chatEnabled: Boolean(room.chatEnabled),
      maxParticipants: 30,
      approvedCount: Math.max(0, Math.min(30, room.approvedCount)),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (room.youtubeUrl) payload.youtubeUrl = room.youtubeUrl.slice(0, 300);
    if (room.youtubeVideoId) payload.youtubeVideoId = room.youtubeVideoId.slice(0, 32);
    if (room.localFileName) payload.localFileName = room.localFileName.slice(0, 240);
    if (room.localFileSizeLabel) payload.localFileSizeLabel = room.localFileSizeLabel.slice(0, 40);
    if (room.localMimeType) payload.localMimeType = room.localMimeType.slice(0, 80);

    await setDoc(doc(db, 'rooms', room.roomId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateRoomInFirestore(
  roomId: string,
  patch: Partial<{
    status: RoomStatus;
    approvedCount: number;
    chatEnabled: boolean;
    hasPassword: boolean;
  }>,
): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const path = `rooms/${roomId}`;
  try {
    const payload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (patch.status !== undefined) payload.status = patch.status;
    if (patch.approvedCount !== undefined) {
      payload.approvedCount = Math.max(0, Math.min(30, patch.approvedCount));
    }
    if (patch.chatEnabled !== undefined) payload.chatEnabled = patch.chatEnabled;
    if (patch.hasPassword !== undefined) payload.hasPassword = patch.hasPassword;
    await updateDoc(doc(db, 'rooms', roomId), payload);
  } catch (error) {
    // Allow graceful recovery if room wasn't persisted or already ended
    console.warn(`Firestore room update skipped for ${path}:`, error);
  }
}

export async function deleteRoomFromFirestore(roomId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const path = `rooms/${roomId}`;
  try {
    await deleteDoc(doc(db, 'rooms', roomId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchHostRoomsFromFirestore(): Promise<HostScreeningSummary[]> {
  const user = auth.currentUser;
  if (!user) return [];
  const path = 'rooms';
  try {
    const q = query(
      collection(db, path),
      where('hostId', '==', user.uid),
      limit(30),
    );
    const snap = await getDocs(q);
    const rows: HostScreeningSummary[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      rows.push({
        roomId: String(d.roomId ?? docSnap.id),
        hostId: String(d.hostId ?? ''),
        hostName: String(d.hostName ?? 'Host'),
        title: String(d.title ?? 'Untitled Screening'),
        description: String(d.description ?? ''),
        sourceType: d.sourceType === 'local' ? 'local' : 'youtube',
        youtubeUrl: typeof d.youtubeUrl === 'string' ? d.youtubeUrl : undefined,
        youtubeVideoId: typeof d.youtubeVideoId === 'string' ? d.youtubeVideoId : undefined,
        localFileName: typeof d.localFileName === 'string' ? d.localFileName : undefined,
        localFileSizeLabel: typeof d.localFileSizeLabel === 'string' ? d.localFileSizeLabel : undefined,
        localMimeType: typeof d.localMimeType === 'string' ? d.localMimeType : undefined,
        visibility: d.visibility === 'invite_only' ? 'invite_only' : 'private',
        status: (d.status as RoomStatus) ?? 'CREATED',
        hasPassword: Boolean(d.hasPassword),
        chatEnabled: Boolean(d.chatEnabled),
        maxParticipants: Number(d.maxParticipants ?? 30),
        approvedCount: Number(d.approvedCount ?? 0),
        createdAt: toIsoString(d.createdAt),
        updatedAt: toIsoString(d.updatedAt),
      });
    });
    rows.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    return rows;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function archiveMessageToFirestore(
  roomId: string,
  msg: {
    id: string;
    senderName: string;
    senderRole: 'HOST' | 'PARTICIPANT';
    text: string;
    isAnnouncement: boolean;
  },
): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  try {
    await setDoc(doc(db, 'rooms', roomId, 'messages', msg.id), {
      messageId: msg.id.slice(0, 128),
      roomId,
      hostId: user.uid,
      senderName: msg.senderName.slice(0, 50),
      senderRole: msg.senderRole,
      text: msg.text.slice(0, 500),
      isAnnouncement: Boolean(msg.isAnnouncement),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    console.warn('Message archive skipped:', error);
  }
}

export async function archiveParticipantToFirestore(
  roomId: string,
  p: {
    id: string;
    username: string;
    role: 'HOST' | 'PARTICIPANT';
    approvalStatus: 'PENDING' | 'APPROVED' | 'REJECTED' | 'REMOVED';
  },
): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  try {
    const ref = doc(db, 'rooms', roomId, 'participants', p.id);
    const existing = await getDocFromServer(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        approvalStatus: p.approvalStatus,
        lastActiveAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        participantId: p.id.slice(0, 128),
        roomId,
        hostId: user.uid,
        username: p.username.slice(0, 50),
        role: p.role,
        approvalStatus: p.approvalStatus,
        joinedAt: serverTimestamp(),
        lastActiveAt: serverTimestamp(),
      });
    }
  } catch (error) {
    console.warn('Participant archive skipped:', error);
  }
}
