export type AgeGroup = 'adult' | 'under_18';
export type PrivateCallPolicy = 'connections_only' | 'everyone' | 'nobody';
export type ConnectionStatus = 'none' | 'pending_outgoing' | 'pending_incoming' | 'connected';

export interface SafetyProfileSettings {
  ageGroup: AgeGroup;
  privateCallPolicy: PrivateCallPolicy;
  safeMode: boolean;
}

export interface CallPermissionInput {
  callerId: string;
  recipientId: string;
  callerAgeGroup: AgeGroup;
  recipientAgeGroup: AgeGroup;
  recipientPolicy: PrivateCallPolicy;
  isMutualConnection: boolean;
  isBlockedEitherWay: boolean;
}

export interface CallPermissionResult {
  allowed: boolean;
  reasonCode:
    | 'ok'
    | 'self_call'
    | 'blocked'
    | 'recipient_disabled'
    | 'under18_requires_connection'
    | 'connections_only';
  reasonMessage: string;
}

export function normalizeSafetySettings(
  input?: Partial<SafetyProfileSettings> | null
): SafetyProfileSettings {
  const ageGroup: AgeGroup = input?.ageGroup === 'under_18' ? 'under_18' : 'adult';
  let privateCallPolicy: PrivateCallPolicy =
    input?.privateCallPolicy === 'everyone' ||
    input?.privateCallPolicy === 'nobody' ||
    input?.privateCallPolicy === 'connections_only'
      ? input.privateCallPolicy
      : 'connections_only';

  // Under-18 safety lock: strangers can never initiate open 'everyone' 1:1 calls
  if (ageGroup === 'under_18' && privateCallPolicy === 'everyone') {
    privateCallPolicy = 'connections_only';
  }

  const safeMode = ageGroup === 'under_18' ? true : input?.safeMode !== false;

  return {
    ageGroup,
    privateCallPolicy,
    safeMode,
  };
}

export function evaluatePrivateCallPermission(input: CallPermissionInput): CallPermissionResult {
  if (!input.callerId || !input.recipientId || input.callerId === input.recipientId) {
    return {
      allowed: false,
      reasonCode: 'self_call',
      reasonMessage: 'You cannot place a private video call to your own account.',
    };
  }

  if (input.isBlockedEitherWay) {
    return {
      allowed: false,
      reasonCode: 'blocked',
      reasonMessage: 'Private calls are blocked between these accounts.',
    };
  }

  if (input.recipientPolicy === 'nobody') {
    return {
      allowed: false,
      reasonCode: 'recipient_disabled',
      reasonMessage: 'This learner has turned off private video calls.',
    };
  }

  if (
    (input.callerAgeGroup === 'under_18' || input.recipientAgeGroup === 'under_18') &&
    !input.isMutualConnection
  ) {
    return {
      allowed: false,
      reasonCode: 'under18_requires_connection',
      reasonMessage:
        'Under-18 safety protection requires an accepted mutual connection before 1:1 video calls.',
    };
  }

  if (input.recipientPolicy === 'connections_only' && !input.isMutualConnection) {
    return {
      allowed: false,
      reasonCode: 'connections_only',
      reasonMessage:
        'This learner only accepts private calls from accepted connections. Send a connection request first.',
    };
  }

  return {
    allowed: true,
    reasonCode: 'ok',
    reasonMessage: 'Private call permitted.',
  };
}

export function sanitizeConversationToken(raw: string, maxLen = 20): string {
  const cleaned = raw
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, maxLen);
  return cleaned || 'user';
}

export function buildPrivateCallConversationName(
  callerId: string,
  recipientId: string,
  callId: string
): string {
  const [first, second] = [callerId, recipientId].sort();
  return `lw-dm-${sanitizeConversationToken(first, 14)}-${sanitizeConversationToken(second, 14)}-${sanitizeConversationToken(callId, 24)}`;
}

export function buildGroupRoomConversationName(roomId: string, sessionEpoch = 'v1'): string {
  return `lw-grp-${sanitizeConversationToken(roomId, 28)}-${sanitizeConversationToken(sessionEpoch, 16)}`;
}

const UNSAFE_CHAT_PATTERNS: RegExp[] = [
  /\b(?:fuck|shit|bitch|asshole|slut|whore|porn|nudes|sexting|kys|kill\s+yourself)\b/i,
  /\b(?:whatsapp\s+me|send\s+me\s+your\s+number|snapchat\s+me|telegram\s+@)\b/i,
];

export function moderateChatMessage(
  rawText: string,
  safeMode: boolean
): { allowed: boolean; cleanedText: string; flaggedReason?: string } {
  const cleanedText = rawText.replace(/\r\n/g, '\n').trim().slice(0, 1200);
  if (!cleanedText) {
    return {
      allowed: false,
      cleanedText: '',
      flaggedReason: 'Message cannot be empty.',
    };
  }

  if (safeMode) {
    for (const pattern of UNSAFE_CHAT_PATTERNS) {
      if (pattern.test(cleanedText)) {
        return {
          allowed: false,
          cleanedText,
          flaggedReason:
            'Blocked by Safe Mode: please keep Global Live Chat respectful, friendly, and age-appropriate without sharing private contact handles.',
        };
      }
    }
  }

  return {
    allowed: true,
    cleanedText,
  };
}
