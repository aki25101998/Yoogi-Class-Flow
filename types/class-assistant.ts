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

export type AssistantOutcome = 'created' | 'updated' | 'skipped' | 'needs_input' | 'deleted' | 'queued';

export interface AssistantResult {
  label: string;
  source?: string;
  outcome: AssistantOutcome;
  detail: string;
}

export type AssistantModule =
  | 'venues'
  | 'classes'
  | 'schedules'
  | 'students'
  | 'coaches'
  | 'belts'
  | 'attendance'
  | 'tuition'
  | 'finance'
  | 'payroll'
  | 'members'
  | 'roles'
  | 'settings';

export type AssistantRiskCategory =
  | 'delete'
  | 'finance'
  | 'payroll'
  | 'permission'
  | 'attendance_review'
  | 'bulk'
  | 'settings';

export type AssistantPendingStatus =
  | 'pending'
  | 'executing'
  | 'confirmed'
  | 'cancelled'
  | 'expired'
  | 'failed';

export interface AssistantPreviewField {
  label: string;
  value: string;
  before?: string;
}

export interface AssistantActionPreview {
  title: string;
  summary: string;
  fields: AssistantPreviewField[];
  warning?: string;
  confirmLabel?: string;
}

export interface AssistantPendingAction {
  id: string;
  chatRequestId: string;
  toolName: string;
  riskCategory: AssistantRiskCategory;
  status: AssistantPendingStatus;
  preview: AssistantActionPreview;
  resultSummary?: string | null;
  errorMessage?: string | null;
  createdAt: string;
  expiresAt: string;
  resolvedAt?: string | null;
}

export interface AssistantEntityRef {
  kind: string;
  id: string;
  label: string;
}

export interface AssistantReply {
  message: string;
  results: AssistantResult[];
  pending: AssistantOperation[];
  pendingActionIds?: string[];
  pendingActions?: AssistantPendingAction[];
  affectedModules?: AssistantModule[];
  entityRefs?: AssistantEntityRef[];
}

export interface AssistantChatTurn {
  id: string;
  sentAt: string;
  message: string;
  fileName: string | null;
  reply: AssistantReply;
}
