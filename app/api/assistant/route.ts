import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { getCurrentOrganizationContext } from '@/services/organization.service';
import { interpretChat } from '@/services/assistant/gemini';
import { cleanOperation, normalizeLabel, operationLabel, validateOperation } from '@/services/assistant/operations';
import { readAssistantWorkbook, type WorkbookItem } from '@/services/assistant/workbook';
import { createClient } from '@/utils/supabase/server';
import { canUseClassAssistant } from '@/utils/auth/class-assistant';
import { ASSISTANT_FILE_LIMIT, ASSISTANT_MESSAGE_LIMIT, type AssistantOperation, type AssistantReply, type AssistantResult } from '@/types/class-assistant';

export const runtime = 'nodejs';
export const maxDuration = 60;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (message: string, status: number) => NextResponse.json({ error: message }, { status });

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
  if (request.headers.get('sec-fetch-site') === 'cross-site') return fail('Yêu cầu không hợp lệ.', 403);
  const context = await getCurrentOrganizationContext();
  if (!context) return fail('Hãy đăng nhập để dùng trợ lý.', 401);
  if (!canUseClassAssistant(context)) return fail('Bạn cần quyền quản trị trung tâm để dùng trợ lý.', 403);

  if (Number(request.headers.get('content-length')) > ASSISTANT_FILE_LIMIT + 100_000) {
    return fail('File Excel phải nhỏ hơn hoặc bằng 4 MB.', 413);
  }

  const form = await request.formData().catch(() => null);
  if (!form) return fail('Không đọc được yêu cầu. Hãy gửi lại tin nhắn hoặc file Excel.', 400);
  const requestId = form.get('requestId');
  if (form.get('organizationId') !== context.organization.id) return fail('Trung tâm đã thay đổi. Hãy mở lại trợ lý.', 409);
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
  const rpc = { p_organization_id: context.organization.id, p_request_id: requestId };
  const persist = (operations: unknown) => supabase.rpc('apply_class_assistant_operations', { ...rpc, p_operations: operations });

  let items: (WorkbookItem & { pendingIndex?: number })[];
  const prior = readPending(form.get('pending'));
  const isRetry = form.get('retry') === 'true';
  if (isRetry) {
    const { data, error } = await persist(null);
    if (!error && Array.isArray(data)) {
      const results = data as AssistantResult[];
      const remaining = prior.filter(operation => !results.some(result => !result.source && result.outcome !== 'needs_input'
        && result.label === operationLabel(operation)));
      return NextResponse.json(replyFor(results, remaining));
    }
  }

  try {
    if (file) {
      if (/\b(chi xem|khong luu|xem truoc|dung luu|chua luu|khong nhap|khong cap nhat|khong them)\b/.test(normalizeLabel(message))) {
        return NextResponse.json({ message: 'Bạn chưa yêu cầu lưu. Hãy gửi lại file khi muốn nhập dữ liệu.', results: [], pending: prior } satisfies AssistantReply);
      }
      items = await readAssistantWorkbook(file, message);
    } else {
      const parsed = await interpretChat(message, prior);
      if (!parsed.operations.length) {
        return NextResponse.json({
          message: parsed.message || 'Bạn muốn thêm học viên hay cập nhật thông tin HLV nào?', results: [], pending: prior,
        } satisfies AssistantReply);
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
  return NextResponse.json(replyFor(results, pending));
}
