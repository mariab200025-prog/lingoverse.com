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

const DEFAULT_ROOMS: GlobalChatRoom[] = [
  {
    id: 'global-lounge',
    name: 'Global Language Lounge',
    description: 'Open multilingual practice room for learners worldwide',
    language: 'Multilingual',
    apirtcRoomName: 'lingoworld_global_lounge_v1',
  },
  {
    id: 'english-fluency',
    name: 'English Fluency Room',
    description: 'Practice daily English conversation and speaking confidence',
    language: 'English',
    apirtcRoomName: 'lingoworld_english_fluency_v1',
  },
  {
    id: 'urdu-hindi-exchange',
    name: 'Urdu & English Exchange',
    description: 'Bilingual speaking practice for Urdu and English learners',
    language: 'Urdu / English',
    apirtcRoomName: 'lingoworld_urdu_english_v1',
  },
];

const STORAGE_MESSAGES_KEY = 'lingoworld_local_room_messages_v1';
const STORAGE_SAFETY_KEY = 'lingoworld_local_safety_v1';

function getStoredMessages(): Record<string, GlobalChatMessage[]> {
  try {
    const raw = localStorage.getItem(STORAGE_MESSAGES_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveStoredMessages(data: Record<string, GlobalChatMessage[]>): void {
  try {
    localStorage.setItem(STORAGE_MESSAGES_KEY, JSON.stringify(data));
  } catch {}
}

function getCurrentUserSummary() {
  try {
    const raw = localStorage.getItem('lingoworld_local_user_v1');
    if (raw) return JSON.parse(raw);
  } catch {}
  return { id: 'guest_' + Math.random().toString(36).slice(2, 8), name: 'Learner' };
}

export async function fetchGlobalChatBootstrap(): Promise<GlobalChatBootstrapResponse> {
  let safety: SafetyProfileSettings = {
    ageGroup: 'adult',
    privateCallPolicy: 'everyone',
    safeMode: true,
  };
  try {
    const saved = localStorage.getItem(STORAGE_SAFETY_KEY);
    if (saved) safety = { ...safety, ...JSON.parse(saved) };
  } catch {}

  const user = getCurrentUserSummary();
  return {
    ok: true,
    rooms: DEFAULT_ROOMS,
    safety,
    onlineUserIds: [user.id],
    learners: [],
    roomMessages: getStoredMessages(),
    groupVideoParticipants: {},
    activeCalls: [],
  };
}

export async function fetchChannelMessages(
  channelType: 'room' | 'dm',
  targetId: string
): Promise<{ channelType: 'room' | 'dm'; channelId: string; messages: GlobalChatMessage[] }> {
  const all = getStoredMessages();
  return {
    channelType,
    channelId: targetId,
    messages: all[targetId] || [],
  };
}

export async function sendGlobalChatMessage(
  channelType: 'room' | 'dm',
  targetId: string,
  text: string
): Promise<{ ok: boolean; message: GlobalChatMessage }> {
  const user = getCurrentUserSummary();
  const msg: GlobalChatMessage = {
    id: 'msg_' + Date.now(),
    channelType,
    channelId: targetId,
    senderId: user.id,
    senderName: user.name || 'Learner',
    text,
    createdAt: new Date().toISOString(),
  };
  const all = getStoredMessages();
  all[targetId] = [...(all[targetId] || []), msg];
  saveStoredMessages(all);
  return { ok: true, message: msg };
}

export async function updateSafetySettings(settings: {
  ageGroup: AgeGroup;
  privateCallPolicy: PrivateCallPolicy;
  safeMode: boolean;
}): Promise<{ ok: boolean; safety: SafetyProfileSettings }> {
  localStorage.setItem(STORAGE_SAFETY_KEY, JSON.stringify(settings));
  return { ok: true, safety: settings };
}

export async function sendConnectionAction(): Promise<{ ok: boolean; learners: GlobalLearnerPeer[] }> {
  return { ok: true, learners: [] };
}

export async function toggleBlockLearner(): Promise<{ ok: boolean; learners: GlobalLearnerPeer[] }> {
  return { ok: true, learners: [] };
}

export async function reportLearner(): Promise<{ ok: boolean }> {
  return { ok: true };
}

export async function invitePrivateCall(
  recipientId: string,
  mode: 'video' | 'audio'
): Promise<{ ok: boolean; call: ActiveCallSession }> {
  const user = getCurrentUserSummary();
  return {
    ok: true,
    call: {
      id: 'call_' + Date.now(),
      callerId: user.id,
      callerName: user.name || 'Learner',
      recipientId,
      recipientName: 'Partner',
      mode,
      status: 'accepted',
      apirtcRoomName: `lingoworld_private_${Date.now()}`,
      createdAt: new Date().toISOString(),
    },
  };
}

export async function respondToCallInvite(
  callId: string,
  decision: 'accept' | 'decline'
): Promise<{ ok: boolean; status: 'accepted' | 'declined' }> {
  return { ok: true, status: decision === 'accept' ? 'accepted' : 'declined' };
}

export async function endPrivateCall(): Promise<{ ok: boolean }> {
  return { ok: true };
}

export async function joinRoomVideoCall(roomId: string): Promise<{
  ok: boolean;
  room: GlobalChatRoom;
  conversationName: string;
  groupVideoParticipants: Record<string, Array<{ id: string; name: string }>>;
}> {
  const room = DEFAULT_ROOMS.find((r) => r.id === roomId) || DEFAULT_ROOMS[0];
  const user = getCurrentUserSummary();
  return {
    ok: true,
    room,
    conversationName: room.apirtcRoomName || `lingoworld_${room.id}_live`,
    groupVideoParticipants: {
      [room.id]: [{ id: user.id, name: user.name || 'Learner' }],
    },
  };
}

export async function leaveRoomVideoCall(): Promise<{
  ok: boolean;
  groupVideoParticipants: Record<string, Array<{ id: string; name: string }>>;
}> {
  return { ok: true, groupVideoParticipants: {} };
}
