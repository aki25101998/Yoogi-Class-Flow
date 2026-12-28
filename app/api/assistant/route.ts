import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { runAssistantAgent } from '@/services/assistant/agent';
import {
  cancelAllPendingActionsForUser,
  claimAssistantRequestRun,
  completeAssistantRequestRun,
  createPendingAction,
  fetchPendingActionsByIds,
  isAdminKeyConfigured,
  pruneAssistantState,
} from '@/services/assistant/confirmation';
import { isValidUuid, safeErrorMessage } from '@/services/assistant/helpers';
import { collectRevalidatePaths } from '@/services/assistant/invalidation';
import { cleanOperation, normalizeLabel, operationLabel, validateOperation } from '@/services/assistant/operations';
import { buildToolContext } from '@/services/assistant/tool-registry';
import { assistantToolRegistry } from '@/services/assistant/tools';
import { readAssistantWorkbook, type WorkbookItem } from '@/services/assistant/workbook';
import { canImportAssistantExcel, getAssistantAccess } from '@/utils/auth/class-assistant';
import { createClient } from '@/utils/supabase/server';
import {
  ASSISTANT_FILE_LIMIT,
  ASSISTANT_HISTORY_MS,
  ASSISTANT_MESSAGE_LIMIT,
  type AssistantChatTurn,
  type AssistantOperation,
  type AssistantReply,
  type AssistantResult,
} from '@/types/class-assistant';

export const runtime = 'nodejs';
export const maxDuration = 60;

const fail = (message: string, status: number) => NextResponse.json({ error: message }, { status });
const historyCutoff = () => new Date(Date.now() - ASSISTANT_HISTORY_MS).toISOString();

export async function GET(request: Request) {
  const requestedOrgId = new URL(request.url).searchParams.get('organizationId');
  const access = await getAssistantAccess(request, requestedOrgId);
  if (access instanceof Response) return access;

  if (isAdminKeyConfigured()) {
    await pruneAssistantState(access.organizationId, access.authUserId).catch(() => undefined);
  }

  const supabase = await createClient();
  const cutoff = historyCutoff();
  const scope = { organization_id: access.organizationId, actor_id: access.authUserId };
  const [{ data, error }] = await Promise.all([
    supabase
      .from('class_assistant_chat')
      .select('request_id, created_at, message, file_name, reply')
      .match(scope)
      .gte('created_at', cutoff)
      .order('created_at', { ascending: false })
      .limit(30),
    supabase.from('class_assistant_chat').delete().match(scope).lt('created_at', cutoff),
  ]);
  if (error) return fail('Chưa tải được lịch sử trò chuyện.', 503);

  const rows = (data ?? []).reverse();
  const allActionIds = [...new Set(
    rows.flatMap(row => {
      const reply = row.reply as AssistantReply | null;
      return Array.isArray(reply?.pendingActionIds) ? reply.pendingActionIds.filter(isValidUuid) : [];
    }),
  )];
  const hydratedMap = await fetchPendingActionsByIds(
    supabase as never,
    access.organizationId,
    access.authUserId,
    allActionIds,
  );

  const turns: AssistantChatTurn[] = rows.map(row => {
    const reply = (row.reply ?? { message: '', results: [], pending: [] }) as AssistantReply;
    const pendingActions = Array.isArray(reply.pendingActionIds)
      ? reply.pendingActionIds.flatMap(id => {
        const found = hydratedMap.get(id);
        return found ? [found] : [];
      })
      : undefined;
    return {
      id: row.request_id,
      sentAt: row.created_at,
      message: row.message,
      fileName: row.file_name,
      reply: {
        message: reply.message ?? '',
        results: Array.isArray(reply.results) ? reply.results : [],
        pending: Array.isArray(reply.pending) ? reply.pending : [],
        ...(reply.pendingActionIds ? { pendingActionIds: reply.pendingActionIds } : {}),
        ...(pendingActions?.length ? { pendingActions } : {}),
        ...(reply.affectedModules ? { affectedModules: reply.affectedModules } : {}),
        ...(reply.entityRefs ? { entityRefs: reply.entityRefs } : {}),
      },
    };
  });

  return NextResponse.json(turns, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function DELETE(request: Request) {
  const requestedOrgId = new URL(request.url).searchParams.get('organizationId');
  const access = await getAssistantAccess(request, requestedOrgId);
  if (access instanceof Response) return access;

  if (isAdminKeyConfigured()) {
    await cancelAllPendingActionsForUser(access.organizationId, access.authUserId).catch(() => undefined);
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from('class_assistant_chat')
    .delete()
    .match({ organization_id: access.organizationId, actor_id: access.authUserId });
  return error ? fail('Chưa xóa được lịch sử trò chuyện.', 503) : new Response(null, { status: 204 });
}

function readPending(value: FormDataEntryValue | null): AssistantOperation[] {
  if (typeof value !== 'string' || value.length > 30_000) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.slice(0, 15).map(cleanOperation).filter(operation => operation !== null) : [];
  } catch {
    return [];
  }
}

function excelReplyFor(results: AssistantResult[], pending: AssistantOperation[]): AssistantReply {
  const created = results.filter(result => result.outcome === 'created').length;
  const updated = results.filter(result => result.outcome === 'updated').length;
  const skipped = results.filter(result => result.outcome === 'skipped').length;
  const issues = results.filter(result => result.outcome === 'needs_input').length;
  const messages = [
    created && `Đã thêm ${created} học viên.`,
    updated && `Đã cập nhật ${updated} HLV.`,
    skipped && `${skipped} hồ sơ đã có thông tin tương ứng.`,
    issues && `${issues} mục cần bổ sung.`,
  ].filter(Boolean);
  return { message: messages.join(' '), results, pending };
}

export async function POST(request: Request) {
  if (Number(request.headers.get('content-length')) > ASSISTANT_FILE_LIMIT + 100_000) {
    return fail('File Excel phải nhỏ hơn hoặc bằng 4 MB.', 413);
  }

  const form = await request.formData().catch(() => null);
  if (!form) return fail('Không đọc được yêu cầu. Hãy gửi lại tin nhắn hoặc file Excel.', 400);

  const requestedOrgId = form.get('organizationId');
  const access = await getAssistantAccess(request, typeof requestedOrgId === 'string' ? requestedOrgId : '');
  if (access instanceof Response) return access;

  const requestId = form.get('requestId');
  if (typeof requestId !== 'string' || !isValidUuid(requestId)) return fail('Yêu cầu không hợp lệ.', 400);

  const rawMessage = form.get('message');
  const message = typeof rawMessage === 'string' ? rawMessage.trim() : '';
  const upload = form.get('file');
  const file = upload instanceof File ? upload : null;
  if (!message && !file) return fail('Hãy nhập tin nhắn hoặc đính kèm Excel.', 400);
  if (message.length > ASSISTANT_MESSAGE_LIMIT) return fail(`Tin nhắn tối đa ${ASSISTANT_MESSAGE_LIMIT} ký tự.`, 400);
  if (file && (file.size === 0 || file.size > ASSISTANT_FILE_LIMIT || !/\.xlsx?$/i.test(file.name))) {
    return fail('Hãy gửi file .xlsx hoặc .xls có dung lượng tối đa 4 MB.', 400);
  }

  const supabase = await createClient();
  const chatIdentity = { organization_id: access.organizationId, actor_id: access.authUserId, request_id: requestId };
  const sentAt = new Date().toISOString();

  const respond = async (reply: AssistantReply) => {
    // Strip large pendingActions preview from stored chat JSONB; GET hydrates live state from assistant_pending_actions.
    const storedReply: AssistantReply = {
      message: reply.message,
      results: reply.results,
      pending: reply.pending,
      ...(reply.pendingActionIds?.length ? { pendingActionIds: reply.pendingActionIds } : {}),
      ...(reply.affectedModules?.length ? { affectedModules: reply.affectedModules } : {}),
      ...(reply.entityRefs?.length ? { entityRefs: reply.entityRefs } : {}),
    };
    const { error } = await supabase.from('class_assistant_chat').upsert({
      ...chatIdentity,
      message,
      file_name: file ? Array.from(file.name).slice(0, 255).join('') : null,
      reply: storedReply,
    }, { onConflict: 'organization_id,actor_id,request_id', ignoreDuplicates: true });
    return NextResponse.json({ ...reply, sentAt, historySaved: !error });
  };

  // --- Branch 1: Excel bulk import (Owner/Admin only, preserves existing RPC) ---
  if (file) {
    if (!canImportAssistantExcel(access.context)) {
      return fail('Chỉ Chủ trung tâm và Quản trị viên mới có quyền nhập file Excel qua trợ lý.', 403);
    }

    const prior = readPending(form.get('pending'));
    const rpc = { p_organization_id: access.organizationId, p_request_id: requestId };
    const persist = (operations: unknown) => supabase.rpc('apply_class_assistant_operations', { ...rpc, p_operations: operations });

    if (form.get('retry') === 'true') {
      const { data: archived } = await supabase.from('class_assistant_chat').select('created_at, reply')
        .match(chatIdentity).gte('created_at', historyCutoff()).maybeSingle();
      if (archived) return NextResponse.json({ ...archived.reply, sentAt: archived.created_at, historySaved: true });

      const { data, error } = await persist(null);
      if (!error && Array.isArray(data)) {
        const results = data as AssistantResult[];
        const remaining = prior.filter(op => !results.some(r => !r.source && r.outcome !== 'needs_input' && r.label === operationLabel(op)));
        return respond(excelReplyFor(results, remaining));
      }
    }

    if (/\b(chi xem|khong luu|xem truoc|dung luu|chua luu|khong nhap|khong cap nhat|khong them)\b/.test(normalizeLabel(message))) {
      return respond({ message: 'Bạn chưa yêu cầu lưu. Hãy gửi lại file khi muốn nhập dữ liệu.', results: [], pending: prior });
    }

    let items: WorkbookItem[];
    try {
      items = await readAssistantWorkbook(file, message);
    } catch (error) {
      return fail(error instanceof Error ? error.message : 'Chưa đọc được file Excel. Hãy thử lại.', 422);
    }

    const checked = items.map(({ operation, issue, source }) => {
      const validated = operation ? validateOperation(operation) : null;
      return {
        operation: validated?.operation,
        issue: issue || validated?.issue,
        source,
        label: operation ? operationLabel(operation) : 'File Excel',
      };
    });
    const { data, error } = await persist(checked.map(({ operation, issue, source, label }) => ({ ...operation, issue, label, source })));
    if (error || !Array.isArray(data) || data.length !== checked.length) {
      if (error?.code === 'PGRST202' || error?.code === '42883') {
        return fail('Trung tâm cần cập nhật cơ sở dữ liệu để bật chức năng nhập Excel.', 503);
      }
      return fail('Chưa xác nhận được kết quả lưu. Hãy dùng nút Thử lại.', 503);
    }

    const results = data as AssistantResult[];
    const affectedModules: AssistantReply['affectedModules'] = [];
    if (results.some(r => r.outcome === 'created')) {
      affectedModules.push('students', 'attendance');
      revalidatePath('/students');
      revalidatePath('/attendance');
    }
    if (results.some(r => r.outcome === 'updated')) {
      affectedModules.push('coaches');
      revalidatePath('/coaches');
    }
    return respond({ ...excelReplyFor(results, prior), affectedModules });
  }

  // --- Branch 2: Full-system tool-calling chat agent ---
  if (!isAdminKeyConfigured()) {
    return fail('Máy chủ chưa cấu hình SUPABASE_SERVICE_ROLE_KEY nên chưa thể chạy Trợ lý AI toàn năng. Vui lòng thêm biến này trên Vercel.', 503);
  }

  let claim;
  try {
    claim = await claimAssistantRequestRun(access.organizationId, access.authUserId, requestId);
  } catch (error) {
    if ((error as { code?: string })?.code === '42883' || (error as { code?: string })?.code === 'PGRST202') {
      return fail('Trung tâm cần áp dụng migration 054 để bật Trợ lý AI toàn năng.', 503);
    }
    return fail('Chưa khởi tạo được lượt xử lý. Bạn hãy thử lại.', 503);
  }

  if (claim.state === 'completed' && claim.response) {
    return NextResponse.json(claim.response);
  }
  if (claim.state === 'running') {
    return fail('Yêu cầu này đang được xử lý, vui lòng chờ trong giây lát.', 409);
  }
  if (claim.state === 'stale') {
    return fail('Chưa xác nhận được kết quả lượt trước. Hãy kiểm tra dữ liệu rồi gửi yêu cầu mới nếu cần.', 409);
  }

  const { data: historyRows } = await supabase
    .from('class_assistant_chat')
    .select('message, reply')
    .match({ organization_id: access.organizationId, actor_id: access.authUserId })
    .gte('created_at', historyCutoff())
    .order('created_at', { ascending: false })
    .limit(6);

  const history = (historyRows ?? []).reverse().map(row => {
    const reply = (row.reply ?? {}) as AssistantReply;
    return {
      message: row.message ?? '',
      replyMessage: reply.message ?? '',
      entityRefs: Array.isArray(reply.entityRefs) ? reply.entityRefs : undefined,
    };
  });

  const toolCtx = buildToolContext(access.context, supabase, access.authUserId, access.profileId);

  try {
    const agentResult = await runAssistantAgent({
      ctx: toolCtx,
      registry: assistantToolRegistry,
      requestId,
      message,
      history,
      queueAction: item => createPendingAction(item),
    });

    for (const path of collectRevalidatePaths(agentResult.affectedModules)) {
      revalidatePath(path);
    }

    const reply: AssistantReply = {
      message: agentResult.message,
      results: agentResult.results,
      pending: [],
      pendingActionIds: agentResult.pendingActions.map(a => a.id),
      pendingActions: agentResult.pendingActions,
      affectedModules: agentResult.affectedModules,
      entityRefs: agentResult.entityRefs,
    };

    const jsonResponse = await respond(reply);
    const body = await jsonResponse.clone().json().catch(() => ({ ...reply, sentAt, historySaved: false }));
    await completeAssistantRequestRun(access.organizationId, access.authUserId, requestId, 'completed', body);
    return jsonResponse;
  } catch (error) {
    // Only mark failed (retryable) when no auto mutation or confirmation card was written.
    await completeAssistantRequestRun(access.organizationId, access.authUserId, requestId, 'failed', null);
    return fail(safeErrorMessage(error, 'Trợ lý chưa xử lý được yêu cầu. Bạn hãy thử lại.'), 503);
  }
}
