import { createAdminClient } from '@/utils/supabase/admin';
import type {
  AssistantActionPreview,
  AssistantPendingAction,
  AssistantPendingStatus,
  AssistantRiskCategory,
} from '@/types/class-assistant';

export const isAdminKeyConfigured = () =>
  Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() && process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());

interface DbPendingActionRow {
  id: string;
  organization_id: string;
  actor_id: string;
  chat_request_id: string;
  tool_name: string;
  args?: Record<string, unknown>;
  preview: AssistantActionPreview;
  risk_category: AssistantRiskCategory;
  status: AssistantPendingStatus;
  result_summary?: string | null;
  error_message?: string | null;
  created_at: string;
  expires_at: string;
  resolved_at?: string | null;
}

export function mapPendingAction(row: DbPendingActionRow): AssistantPendingAction {
  const expired = row.status === 'pending' && Date.parse(row.expires_at) <= Date.now();
  return {
    id: row.id,
    chatRequestId: row.chat_request_id,
    toolName: row.tool_name,
    riskCategory: row.risk_category,
    status: expired ? 'expired' : row.status,
    preview: row.preview,
    resultSummary: row.result_summary ?? null,
    errorMessage: row.error_message ?? null,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    resolvedAt: row.resolved_at ?? null,
  };
}

export type ClaimRunResult =
  | { state: 'claimed' }
  | { state: 'running' }
  | { state: 'stale' }
  | { state: 'completed'; response: Record<string, unknown> | null };

export async function claimAssistantRequestRun(
  orgId: string,
  actorId: string,
  requestId: string,
): Promise<ClaimRunResult> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc('claim_assistant_request_run', {
    p_org_id: orgId,
    p_actor_id: actorId,
    p_request_id: requestId,
  });
  if (error || !data) {
    throw error ?? new Error('Không thể khởi tạo trạng thái yêu cầu.');
  }
  return data as ClaimRunResult;
}

export async function completeAssistantRequestRun(
  orgId: string,
  actorId: string,
  requestId: string,
  status: 'completed' | 'failed',
  response: Record<string, unknown> | null,
): Promise<void> {
  const admin = createAdminClient();
  const { error } = await admin.rpc('complete_assistant_request_run', {
    p_org_id: orgId,
    p_actor_id: actorId,
    p_request_id: requestId,
    p_status: status,
    p_response: response,
  });
  if (error) console.error('complete_assistant_request_run failed:', error.message);
}

export async function createPendingAction(input: {
  orgId: string;
  actorId: string;
  chatRequestId: string;
  toolName: string;
  args: Record<string, unknown>;
  preview: AssistantActionPreview;
  riskCategory: AssistantRiskCategory;
}): Promise<AssistantPendingAction> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc('create_assistant_pending_action', {
    p_org_id: input.orgId,
    p_actor_id: input.actorId,
    p_chat_request_id: input.chatRequestId,
    p_tool_name: input.toolName,
    p_args: input.args,
    p_preview: input.preview,
    p_risk_category: input.riskCategory,
  });
  if (error || !data) throw error ?? new Error('Không tạo được thẻ xác nhận.');
  return mapPendingAction(data as DbPendingActionRow);
}

export async function claimPendingAction(
  orgId: string,
  actorId: string,
  actionId: string,
): Promise<
  | { state: 'claimed'; action: AssistantPendingAction; args: Record<string, unknown> }
  | { state: 'expired' | 'conflict'; action: AssistantPendingAction }
  | { state: 'not_found' }
> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc('claim_assistant_pending_action', {
    p_org_id: orgId,
    p_actor_id: actorId,
    p_action_id: actionId,
  });
  if (error || !data) throw error ?? new Error('Không nhận được trạng thái thẻ xác nhận.');
  const payload = data as { state: 'claimed' | 'expired' | 'conflict' | 'not_found'; action: DbPendingActionRow | null };
  if (payload.state === 'not_found' || !payload.action) return { state: 'not_found' };
  if (payload.state === 'claimed') {
    return { state: 'claimed', action: mapPendingAction(payload.action), args: payload.action.args ?? {} };
  }
  return { state: payload.state, action: mapPendingAction(payload.action) };
}

export async function resolvePendingAction(
  orgId: string,
  actorId: string,
  actionId: string,
  status: 'confirmed' | 'failed',
  summary: string | null,
  errorMessage: string | null,
): Promise<AssistantPendingAction | null> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc('resolve_assistant_pending_action', {
    p_org_id: orgId,
    p_actor_id: actorId,
    p_action_id: actionId,
    p_status: status,
    p_summary: summary,
    p_error: errorMessage,
  });
  if (error) {
    console.error('resolve_assistant_pending_action failed:', error.message);
    return null;
  }
  const payload = data as { updated: boolean; action?: DbPendingActionRow };
  return payload.updated && payload.action ? mapPendingAction(payload.action) : null;
}

export async function cancelPendingAction(
  orgId: string,
  actorId: string,
  actionId: string,
): Promise<
  | { state: 'cancelled' | 'expired' | 'conflict'; action: AssistantPendingAction }
  | { state: 'not_found' }
> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc('cancel_assistant_pending_action', {
    p_org_id: orgId,
    p_actor_id: actorId,
    p_action_id: actionId,
  });
  if (error || !data) throw error ?? new Error('Không hủy được thẻ xác nhận.');
  const payload = data as { state: 'cancelled' | 'expired' | 'conflict' | 'not_found'; action: DbPendingActionRow | null };
  if (payload.state === 'not_found' || !payload.action) return { state: 'not_found' };
  return { state: payload.state, action: mapPendingAction(payload.action) };
}

export async function cancelAllPendingActionsForUser(orgId: string, actorId: string): Promise<void> {
  const admin = createAdminClient();
  const { error } = await admin.rpc('cancel_pending_assistant_actions_for_user', {
    p_org_id: orgId,
    p_actor_id: actorId,
  });
  if (error) console.error('cancel_pending_assistant_actions_for_user failed:', error.message);
}

export async function pruneAssistantState(orgId: string, actorId: string): Promise<void> {
  const admin = createAdminClient();
  const { error } = await admin.rpc('prune_assistant_state', {
    p_org_id: orgId,
    p_actor_id: actorId,
  });
  if (error) console.error('prune_assistant_state failed:', error.message);
}

export async function fetchPendingActionsByIds(
  supabase: ReturnType<typeof createAdminClient>,
  orgId: string,
  actorId: string,
  ids: string[],
): Promise<Map<string, AssistantPendingAction>> {
  const map = new Map<string, AssistantPendingAction>();
  if (ids.length === 0) return map;
  const { data, error } = await supabase
    .from('assistant_pending_actions')
    .select('id, organization_id, actor_id, chat_request_id, tool_name, preview, risk_category, status, result_summary, error_message, created_at, expires_at, resolved_at')
    .eq('organization_id', orgId)
    .eq('actor_id', actorId)
    .in('id', ids);
  if (error || !data) return map;
  for (const row of data as DbPendingActionRow[]) {
    map.set(row.id, mapPendingAction(row));
  }
  return map;
}
