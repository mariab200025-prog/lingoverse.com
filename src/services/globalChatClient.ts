import type {
  ActiveCallSession,
  GlobalChatMessage,
  GlobalChatRoom,
  GlobalLearnerPeer,
} from '../types';
import type { AgeGroup, PrivateCallPolicy, SafetyProfileSettings } from '../utils/globalChatSafety';

export interface GlobalChatBootstrapResponse {
  ok: boolean;
  rooms: GlobalChatRoom[];
  safety: SafetyProfileSettings;
  onlineUserIds: string[];
  learners: GlobalLearnerPeer[];
  roomMessages: Record<string, GlobalChatMessage[]>;
  groupVideoParticipants: Record<string, Array<{ id: string; name: string }>>;
  activeCalls: ActiveCallSession[];
}

async function handleJson<T>(res: Response): Promise<T> {
  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  if (!res.ok) {
    const errObj = (payload && typeof payload === 'object' ? payload : {}) as {
      error?: string;
      code?: string;
    };
    const error = new Error(errObj.error || `Request failed (${res.status})`) as Error & {
      code?: string;
      status?: number;
    };
    error.code = errObj.code;
    error.status = res.status;
    throw error;
  }
  return payload as T;
}

export async function fetchGlobalChatBootstrap(): Promise<GlobalChatBootstrapResponse> {
  const res = await fetch('/api/global-chat/bootstrap', { credentials: 'include' });
  return handleJson<GlobalChatBootstrapResponse>(res);
}

export async function fetchChannelMessages(
  channelType: 'room' | 'dm',
  targetId: string
): Promise<{ channelType: 'room' | 'dm'; channelId: string; messages: GlobalChatMessage[] }> {
  const qs = new URLSearchParams({ channelType, targetId });
  const res = await fetch(`/api/global-chat/messages?${qs.toString()}`, {
    credentials: 'include',
  });
  return handleJson(res);
}

export async function sendGlobalChatMessage(
  channelType: 'room' | 'dm',
  targetId: string,
  text: string
): Promise<{ ok: boolean; message: GlobalChatMessage }> {
  const res = await fetch('/api/global-chat/messages', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ channelType, targetId, text }),
  });
  return handleJson(res);
}

export async function updateSafetySettings(settings: {
  ageGroup: AgeGroup;
  privateCallPolicy: PrivateCallPolicy;
  safeMode: boolean;
}): Promise<{ ok: boolean; safety: SafetyProfileSettings }> {
  const res = await fetch('/api/global-chat/safety', {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  });
  return handleJson(res);
}

export async function sendConnectionAction(
  targetUserId: string,
  action: 'request' | 'accept' | 'decline' | 'remove'
): Promise<{ ok: boolean; learners: GlobalLearnerPeer[] }> {
  const res = await fetch('/api/global-chat/connections', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ targetUserId, action }),
  });
  return handleJson(res);
}

export async function toggleBlockLearner(
  targetUserId: string,
  blocked: boolean
): Promise<{ ok: boolean; learners: GlobalLearnerPeer[] }> {
  const res = await fetch('/api/global-chat/block', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ targetUserId, blocked }),
  });
  return handleJson(res);
}

export async function reportLearner(
  targetUserId: string,
  reason: string
): Promise<{ ok: boolean }> {
  const res = await fetch('/api/global-chat/report', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ targetUserId, reason }),
  });
  return handleJson(res);
}

export async function invitePrivateCall(
  recipientId: string,
  mode: 'video' | 'audio'
): Promise<{ ok: boolean; call: ActiveCallSession }> {
  const res = await fetch('/api/global-chat/calls/invite', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ recipientId, mode }),
  });
  return handleJson(res);
}

export async function respondToCallInvite(
  callId: string,
  decision: 'accept' | 'decline'
): Promise<{ ok: boolean; status: 'accepted' | 'declined'; call?: ActiveCallSession }> {
  const res = await fetch(`/api/global-chat/calls/${encodeURIComponent(callId)}/respond`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ decision }),
  });
  return handleJson(res);
}

export async function endPrivateCall(callId: string): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/global-chat/calls/${encodeURIComponent(callId)}/end`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
  });
  return handleJson(res);
}

export async function joinRoomVideoCall(roomId: string): Promise<{
  ok: boolean;
  room: GlobalChatRoom;
  conversationName: string;
  groupVideoParticipants: Record<string, Array<{ id: string; name: string }>>;
}> {
  const res = await fetch(`/api/global-chat/rooms/${encodeURIComponent(roomId)}/join-video`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
  });
  return handleJson(res);
}

export async function leaveRoomVideoCall(roomId: string): Promise<{
  ok: boolean;
  groupVideoParticipants: Record<string, Array<{ id: string; name: string }>>;
}> {
  const res = await fetch(`/api/global-chat/rooms/${encodeURIComponent(roomId)}/leave-video`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
  });
  return handleJson(res);
}
