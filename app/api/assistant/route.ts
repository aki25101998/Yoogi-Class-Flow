import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { getCurrentOrganizationContext } from '@/services/organization.service';
import { interpretChat } from '@/services/assistant/gemini';
import { cleanOperation, normalizeLabel, operationLabel, validateOperation } from '@/services/assistant/operations';
import { readAssistantWorkbook, type WorkbookItem } from '@/services/assistant/workbook';
import { createClient } from '@/utils/supabase/server';
import { canUseClassAssistant } from '@/utils/auth/class-assistant';
import { ASSISTANT_FILE_LIMIT, ASSISTANT_HISTORY_MS, ASSISTANT_MESSAGE_LIMIT, type AssistantChatTurn, type AssistantOperation, type AssistantReply, type AssistantResult } from '@/types/class-assistant';

export const runtime = 'nodejs';
export const maxDuration = 60;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (message: string, status: number) => NextResponse.json({ error: message }, { status });
const historyCutoff = () => new Date(Date.now() - ASSISTANT_HISTORY_MS).toISOString();

async function getAssistantAccess(request: Request) {
  if (request.headers.get('sec-fetch-site') === 'cross-site') return fail('Yêu cầu không hợp lệ.', 403);
  const context = await getCurrentOrganizationContext();
  if (!context) return fail('Hãy đăng nhập để dùng trợ lý.', 401);
  if (!canUseClassAssistant(context)) return fail('Bạn cần quyền quản trị trung tâm để dùng trợ lý.', 403);
  return { organizationId: context.organization.id, actorId: context.profile.auth_user_id as string };
}

export async function GET(request: Request) {
  const access = await getAssistantAccess(request);
  if (access instanceof Response) return access;
  if (new URL(request.url).searchParams.get('organizationId') !== access.organizationId) {
    return fail('Trung tâm đã thay đổi. Hãy mở lại trợ lý.', 409);
  }

  const supabase = await createClient();
  const cutoff = historyCutoff();
  const scope = { organization_id: access.organizationId, actor_id: access.actorId };
  const [{ data, error }] = await Promise.all([
    supabase.from('class_assistant_chat').select('request_id, created_at, message, file_name, reply')
      .match(scope).gte('created_at', cutoff).order('created_at', { ascending: false }).limit(30),
    supabase.from('class_assistant_chat').delete().match(scope).lt('created_at', cutoff),
  ]);
  if (error) return fail('Chưa tải được lịch sử trò chuyện.', 503);

  const turns: AssistantChatTurn[] = data.reverse().map(row => ({
    id: row.request_id, sentAt: row.created_at, message: row.message, fileName: row.file_name, reply: row.reply,
  }));
  return NextResponse.json(turns, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function DELETE(request: Request) {
  const access = await getAssistantAccess(request);
  if (access instanceof Response) return access;
  if (new URL(request.url).searchParams.get('organizationId') !== access.organizationId) {
    return fail('Trung tâm đã thay đổi. Hãy mở lại trợ lý.', 409);
  }
  const supabase = await createClient();
  const { error } = await supabase.from('class_assistant_chat').delete()
    .match({ organization_id: access.organizationId, actor_id: access.actorId });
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

function replyFor(results: AssistantResult[], pending: AssistantOperation[]): AssistantReply {
  const created = results.filter(result => result.outcome === 'created').length;
  const updated = results.filter(result => result.outcome === 'updated').length;
  const skipped = results.filter(result => result.outcome === 'skipped').length;
  const issues = results.filter(result => result.outcome === 'needs_input').length;
  const messages = [created && `Đã thêm ${created} học viên.`, updated && `Đã cập nhật ${updated} HLV.`,
    skipped && `${skipped} hồ sơ đã có thông tin tương ứng.`, issues && `${issues} mục cần bổ sung.`].filter(Boolean);
  return { message: messages.join(' '), results, pending };
}

export async function POST(request: Request) {
  const access = await getAssistantAccess(request);
  if (access instanceof Response) return access;

  if (Number(request.headers.get('content-length')) > ASSISTANT_FILE_LIMIT + 100_000) {
    return fail('File Excel phải nhỏ hơn hoặc bằng 4 MB.', 413);
  }

  const form = await request.formData().catch(() => null);
  if (!form) return fail('Không đọc được yêu cầu. Hãy gửi lại tin nhắn hoặc file Excel.', 400);
  const requestId = form.get('requestId');
  if (form.get('organizationId') !== access.organizationId) return fail('Trung tâm đã thay đổi. Hãy mở lại trợ lý.', 409);
  if (typeof requestId !== 'string' || !uuid.test(requestId)) return fail('Yêu cầu không hợp lệ.', 400);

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
  const rpc = { p_organization_id: access.organizationId, p_request_id: requestId };
  const persist = (operations: unknown) => supabase.rpc('apply_class_assistant_operations', { ...rpc, p_operations: operations });
  const chatIdentity = { organization_id: access.organizationId, actor_id: access.actorId, request_id: requestId };
  const sentAt = new Date().toISOString();
  const respond = async (reply: AssistantReply) => {
    const { error } = await supabase.from('class_assistant_chat').upsert({
      ...chatIdentity, message, file_name: file ? Array.from(file.name).slice(0, 255).join('') : null, reply,
    }, { onConflict: 'organization_id,actor_id,request_id', ignoreDuplicates: true });
    return NextResponse.json({ ...reply, sentAt, historySaved: !error });
  };

  let items: (WorkbookItem & { pendingIndex?: number })[];
  const prior = readPending(form.get('pending'));
  const isRetry = form.get('retry') === 'true';
  if (isRetry) {
    const { data: archived } = await supabase.from('class_assistant_chat').select('created_at, reply')
      .match(chatIdentity).gte('created_at', historyCutoff()).maybeSingle();
    if (archived) return NextResponse.json({ ...archived.reply, sentAt: archived.created_at, historySaved: true });

    const { data, error } = await persist(null);
    if (!error && Array.isArray(data)) {
      const results = data as AssistantResult[];
      const remaining = prior.filter(operation => !results.some(result => !result.source && result.outcome !== 'needs_input'
        && result.label === operationLabel(operation)));
      return respond(replyFor(results, remaining));
    }
  }

  try {
    if (file) {
      if (/\b(chi xem|khong luu|xem truoc|dung luu|chua luu|khong nhap|khong cap nhat|khong them)\b/.test(normalizeLabel(message))) {
        return respond({ message: 'Bạn chưa yêu cầu lưu. Hãy gửi lại file khi muốn nhập dữ liệu.', results: [], pending: prior });
      }
      items = await readAssistantWorkbook(file, message);
    } else {
      const parsed = await interpretChat(message, prior);
      if (!parsed.operations.length) {
        return respond({
          message: parsed.message || 'Bạn muốn thêm học viên hay cập nhật thông tin HLV nào?', results: [], pending: prior,
        });
      }
      items = parsed.operations.map(({ operation, pendingIndex }, index) => ({ operation, pendingIndex, source: String(index + 1) }));
    }
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'Trợ lý chưa đọc được yêu cầu. Hãy thử lại.', file ? 422 : 503);
  }

  const checked = items.map(({ operation, issue, source }) => {
    const validated = operation ? validateOperation(operation) : null;
    return { operation: validated?.operation, issue: issue || validated?.issue,
      source: file ? source : undefined, label: operation ? operationLabel(operation) : 'File Excel' };
  });

  const operations = checked.map(({ operation, issue, source, label }) => ({ ...operation, issue, label, source }));
  const { data, error } = await persist(operations);
  if (error || !Array.isArray(data) || data.length !== checked.length) {
    if (error?.code === 'PGRST202' || error?.code === '42883') return fail('Trung tâm cần cập nhật cơ sở dữ liệu để bật chức năng lưu từ trợ lý.', 503);
    return fail('Chưa xác nhận được kết quả lưu. Hãy dùng nút Thử lại.', 503);
  }

  const results = data as AssistantResult[];
  const newPending = checked.flatMap(({ operation }, index) => operation && results[index]?.outcome === 'needs_input' ? [operation] : []);
  const pending = file ? prior : [...newPending, ...prior.filter((_, index) => !items.some(item => item.pendingIndex === index))].slice(0, 15);
  if (results.some(result => result.outcome === 'created')) {
    revalidatePath('/students');
    revalidatePath('/attendance');
  }
  if (results.some(result => result.outcome === 'updated')) revalidatePath('/coaches');
  return respond(replyFor(results, pending));
}
