import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import {
  cancelPendingAction,
  claimPendingAction,
  isAdminKeyConfigured,
  resolvePendingAction,
} from '@/services/assistant/confirmation';
import { isValidUuid, safeErrorMessage } from '@/services/assistant/helpers';
import { collectRevalidatePaths } from '@/services/assistant/invalidation';
import { buildToolContext } from '@/services/assistant/tool-registry';
import { assistantToolRegistry } from '@/services/assistant/tools';
import { getAssistantAccess } from '@/utils/auth/class-assistant';
import { createClient } from '@/utils/supabase/server';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request: Request) {
  const rawBody = await request.json().catch(() => null) as {
    organizationId?: unknown;
    actionId?: unknown;
    decision?: unknown;
  } | null;

  if (!rawBody) {
    return NextResponse.json({ error: 'Yêu cầu không hợp lệ.' }, { status: 400 });
  }

  const access = await getAssistantAccess(
    request,
    typeof rawBody.organizationId === 'string' ? rawBody.organizationId : '',
  );
  if (access instanceof Response) return access;

  if (!isAdminKeyConfigured()) {
    return NextResponse.json(
      { error: 'Máy chủ chưa cấu hình SUPABASE_SERVICE_ROLE_KEY nên chưa thể xác nhận thao tác.' },
      { status: 503 },
    );
  }

  const { actionId, decision } = rawBody;
  if (!isValidUuid(actionId) || (decision !== 'confirm' && decision !== 'cancel')) {
    return NextResponse.json({ error: 'Thiếu mã xác nhận hoặc lựa chọn không hợp lệ.' }, { status: 400 });
  }

  if (decision === 'cancel') {
    const cancelled = await cancelPendingAction(access.organizationId, access.authUserId, actionId);
    if (cancelled.state === 'not_found') {
      return NextResponse.json({ error: 'Không tìm thấy yêu cầu xác nhận.' }, { status: 404 });
    }
    if (cancelled.state === 'expired' || cancelled.state === 'conflict') {
      return NextResponse.json(
        {
          error: cancelled.state === 'expired' ? 'Yêu cầu xác nhận đã hết hạn.' : 'Yêu cầu này đã được xử lý hoặc bị hủy.',
          action: cancelled.action,
        },
        { status: 409 },
      );
    }
    return NextResponse.json({ action: cancelled.action, affectedModules: [] });
  }

  // Atomic claim: pending -> executing (ignores any client-supplied business args!)
  const claimed = await claimPendingAction(access.organizationId, access.authUserId, actionId);
  if (claimed.state === 'not_found') {
    return NextResponse.json({ error: 'Không tìm thấy yêu cầu xác nhận.' }, { status: 404 });
  }
  if (claimed.state !== 'claimed') {
    return NextResponse.json(
      {
        error: claimed.state === 'expired' ? 'Yêu cầu xác nhận đã hết hạn.' : 'Yêu cầu này đã được xử lý hoặc bị hủy.',
        action: claimed.action,
      },
      { status: 409 },
    );
  }

  const tool = assistantToolRegistry.get(claimed.action.toolName);
  if (!tool) {
    const resolved = await resolvePendingAction(
      access.organizationId,
      access.authUserId,
      actionId,
      'failed',
      null,
      'Công cụ này không còn khả dụng trên trợ lý.',
    );
    return NextResponse.json({ error: 'Công cụ không còn khả dụng.', action: resolved ?? claimed.action }, { status: 403 });
  }

  const supabase = await createClient();
  const toolCtx = buildToolContext(access.context, supabase, access.authUserId, access.profileId);

  // Re-check authorization at confirmation time in case role/permissions changed within TTL.
  if (!tool.authorize(toolCtx, claimed.args)) {
    const resolved = await resolvePendingAction(
      access.organizationId,
      access.authUserId,
      actionId,
      'failed',
      null,
      'Bạn không còn quyền thực hiện thao tác này.',
    );
    return NextResponse.json({ error: 'Bạn không còn quyền thực hiện thao tác này.', action: resolved ?? claimed.action }, { status: 403 });
  }

  try {
    const result = await tool.execute(toolCtx, claimed.args, { requestId: claimed.action.id, callIndex: 0 });
    if (!result.ok) {
      const resolved = await resolvePendingAction(
        access.organizationId,
        access.authUserId,
        actionId,
        'failed',
        null,
        result.error || 'Không thực hiện được thao tác.',
      );
      return NextResponse.json(
        { error: result.error || 'Không thực hiện được thao tác.', action: resolved ?? claimed.action },
        { status: 422 },
      );
    }

    const affectedModules = result.modules ?? tool.modules;
    for (const path of collectRevalidatePaths(affectedModules)) {
      revalidatePath(path);
    }

    const resolved = await resolvePendingAction(
      access.organizationId,
      access.authUserId,
      actionId,
      'confirmed',
      result.summary ?? 'Đã thực hiện thành công.',
      null,
    );
    return NextResponse.json({ action: resolved ?? { ...claimed.action, status: 'confirmed', resultSummary: result.summary ?? 'Đã thực hiện thành công.' }, affectedModules });
  } catch (error) {
    const message = safeErrorMessage(error, 'Không hoàn tất được thao tác. Vui lòng kiểm tra dữ liệu.');
    const resolved = await resolvePendingAction(access.organizationId, access.authUserId, actionId, 'failed', null, message);
    return NextResponse.json({ error: message, action: resolved ?? claimed.action }, { status: 500 });
  }
}
