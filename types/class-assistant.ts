export const ASSISTANT_FILE_LIMIT = 4 * 1024 * 1024;
export const ASSISTANT_ROW_LIMIT = 300;
export const ASSISTANT_MESSAGE_LIMIT = 3000;
export const ASSISTANT_HISTORY_MS = 48 * 60 * 60 * 1000;

export const studentFields = [
  'name', 'dob', 'venue_name', 'class_name', 'belt_name', 'phone', 'parent_name', 'parent_phone',
  'email', 'address', 'gender', 'note', 'external_id',
] as const;

export const coachFields = [
  'lookup_name', 'lookup_email', 'lookup_code', 'nickname', 'phone', 'level', 'membership_number',
  'dob', 'gender', 'address', 'note', 'cccd',
] as const;

export type AssistantField = (typeof studentFields)[number] | (typeof coachFields)[number];
export type AssistantOperation = {
  kind: 'student' | 'coach';
  fields: Partial<Record<AssistantField, string>>;
};

export type AssistantOutcome = 'created' | 'updated' | 'skipped' | 'needs_input';

export interface AssistantResult {
  label: string;
  source?: string;
  outcome: AssistantOutcome;
  detail: string;
}

export interface AssistantReply {
  message: string;
  results: AssistantResult[];
  pending: AssistantOperation[];
}

export interface AssistantChatTurn {
  id: string;
  sentAt: string;
  message: string;
  fileName: string | null;
  reply: AssistantReply;
}
