import { coachFields, studentFields, type AssistantOperation } from '@/types/class-assistant';
import { asRecord, cleanOperation } from './operations';

export const assistantModelConfigured = () => Boolean(process.env.GEMINI_API_KEY?.trim());

export interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: {
    id?: string;
    name: string;
    args?: Record<string, unknown>;
  };
  functionResponse?: {
    id?: string;
    name: string;
    response: Record<string, unknown>;
  };
  [key: string]: unknown;
}

export interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

export interface GeminiFunctionDeclaration {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, Record<string, unknown>>;
    required?: string[];
  };
}

export interface GeminiToolTurnResult {
  parts: GeminiPart[];
  functionCalls: { id?: string; name: string; args: Record<string, unknown> }[];
  text: string;
  finishReason: string;
}

function getGeminiConfig() {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) {
    throw new Error('Trợ lý AI cần được cấu hình GEMINI_API_KEY trên máy chủ.');
  }
  const model = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
  if (!/^[\w.-]+$/.test(model)) {
    throw new Error('Tên mô hình Gemini trên máy chủ không hợp lệ.');
  }
  return { key, model };
}

export async function generateStructured(instruction: string, input: unknown, schema: object): Promise<unknown> {
  const { key, model } = getGeminiConfig();

  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: instruction }] },
      contents: [{ role: 'user', parts: [{ text: JSON.stringify(input) }] }],
      generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema, temperature: 0, maxOutputTokens: 4096 },
    }),
    cache: 'no-store',
    signal: AbortSignal.timeout(25_000),
  }).catch(() => { throw new Error('Chưa kết nối được với Gemini. Bạn hãy thử lại.'); });

  if (!response.ok) throw new Error('Gemini chưa xử lý được yêu cầu. Hãy thử lại hoặc kiểm tra cấu hình Gemini trên máy chủ.');
  const candidate = (await response.json()).candidates?.[0];
  if (candidate?.finishReason !== 'STOP') throw new Error('Chưa đọc được trọn vẹn yêu cầu. Bạn có thể gửi từng nhóm hồ sơ nhỏ hơn.');
  const content = candidate.content?.parts?.filter((part: { thought?: boolean }) => !part.thought)
    .map((part: { text?: string }) => part.text).join('');
  try {
    return JSON.parse(content);
  } catch {
    throw new Error('Chưa đọc được nội dung Gemini trả về. Hãy gửi lại yêu cầu.');
  }
}

export async function generateWithTools(input: {
  systemInstruction: string;
  contents: GeminiContent[];
  declarations: GeminiFunctionDeclaration[];
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<GeminiToolTurnResult> {
  const { key, model } = getGeminiConfig();
  const doFetch = input.fetchImpl ?? fetch;
  const timeoutMs = Math.max(2_000, Math.min(input.timeoutMs ?? 18_000, 25_000));

  const body: Record<string, unknown> = {
    systemInstruction: { parts: [{ text: input.systemInstruction }] },
    contents: input.contents,
    generationConfig: {
      temperature: 0,
      maxOutputTokens: 8192,
    },
  };
  if (input.declarations.length > 0) {
    body.tools = [{ functionDeclarations: input.declarations }];
  }

  const startedAt = Date.now();
  let response: Response | undefined;
  let lastStatus = 0;
  let lastErrText = '';

  for (let attempt = 0; attempt < 2; attempt++) {
    const remainingMs = timeoutMs - (Date.now() - startedAt);
    if (attempt > 0 && remainingMs < 4_500) break;
    if (attempt > 0) {
      await new Promise(resolve => setTimeout(resolve, 800));
    }

    try {
      response = await doFetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(body),
        cache: 'no-store',
        signal: AbortSignal.timeout(Math.max(2_000, timeoutMs - (Date.now() - startedAt))),
      });
    } catch {
      if (attempt === 0 && timeoutMs - (Date.now() - startedAt) >= 4_500) continue;
      throw new Error('Chưa kết nối được với Gemini (mạng chậm hoặc hết thời gian chờ). Bạn hãy thử lại.');
    }

    if (response.ok) break;
    lastStatus = response.status;
    lastErrText = await response.text().catch(() => '');
    console.error('Gemini API error:', response.status, `(attempt ${attempt + 1})`, lastErrText.slice(0, 400));

    const transient = response.status === 500 || response.status === 502 || response.status === 503 || response.status === 504;
    if (!transient) break;
  }

  if (!response || !response.ok) {
    if (lastStatus === 400 || lastStatus === 404) {
      throw new Error('Cấu hình mô hình Gemini chưa tương thích với gọi công cụ. Hãy kiểm tra GEMINI_MODEL trên máy chủ.');
    }
    if (lastStatus === 429) {
      throw new Error('Gemini đang tạm hết hạn mức. Bạn đợi một lát rồi thử lại nhé.');
    }
    if (lastStatus === 503) {
      throw new Error('Gemini đang quá tải tạm thời. Bạn đợi vài giây rồi bấm Thử lại nhé.');
    }
    throw new Error('Gemini chưa xử lý được yêu cầu. Bạn hãy thử lại.');
  }

  const payload = await response.json().catch(() => null) as {
    candidates?: Array<{
      finishReason?: string;
      content?: { parts?: GeminiPart[] };
    }>;
  } | null;

  const candidate = payload?.candidates?.[0];
  if (!candidate) {
    throw new Error('Gemini không trả về phản hồi. Hãy diễn đạt lại ngắn gọn hơn.');
  }
  const finishReason = candidate.finishReason || 'UNKNOWN';
  // Keep raw parts verbatim so thoughtSignature and opaque metadata survive multi-turn tool calls.
  const parts = Array.isArray(candidate.content?.parts) ? candidate.content.parts : [];
  const functionCalls = parts
    .filter(part => part.functionCall && typeof part.functionCall.name === 'string')
    .map(part => ({
      id: part.functionCall?.id,
      name: part.functionCall!.name,
      args: asRecord(part.functionCall?.args),
    }));
  const text = parts
    .filter(part => !part.thought && typeof part.text === 'string')
    .map(part => part.text ?? '')
    .join('')
    .trim();

  if (finishReason !== 'STOP' && functionCalls.length === 0) {
    if (finishReason === 'MAX_TOKENS') {
      throw new Error('Phản hồi quá dài nên bị cắt ngang. Hãy chia nhỏ yêu cầu hơn nhé.');
    }
    if (finishReason === 'SAFETY' || finishReason === 'RECITATION') {
      throw new Error('Nội dung yêu cầu chưa thể xử lý tự động. Hãy diễn đạt lại rõ ràng hơn.');
    }
    if (!text) {
      throw new Error('Trợ lý chưa đọc trọn vẹn yêu cầu. Bạn hãy thử gửi lại.');
    }
  }

  return { parts, functionCalls, text, finishReason };
}

const fields = [...new Set([...studentFields, ...coachFields])];
const chatSchema = {
  type: 'object',
  properties: {
    message: { type: 'string' },
    operations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['student', 'coach'] },
          fields: {
            type: 'array',
            items: {
              type: 'object',
              properties: { key: { type: 'string', enum: fields }, value: { type: 'string' } },
              required: ['key', 'value'],
            },
          },
          pendingIndex: { type: 'integer' },
        },
        required: ['kind', 'fields'],
      },
    },
  },
  required: ['message', 'operations'],
};

const chatInstruction = `Bạn là trợ lý nhập hồ sơ cho Yoogi Class Flow. Hãy hiểu tiếng Việt tự nhiên và trích xuất JSON.
Chỉ trích xuất hai thao tác người dùng đang thực sự yêu cầu: thêm học viên mới (student) và cập nhật HLV hiện có (coach).
Câu như “Có bé Nguyễn Gia An mới, sinh 15/09/2016, học lớp Taekwondo 1” là yêu cầu thêm học viên.
fields chứa từng cặp key và value. Mỗi key chỉ xuất hiện một lần cho mỗi hồ sơ.
Nếu người dùng chỉ hỏi hướng dẫn, đưa ví dụ, yêu cầu xem trước, hủy hoặc muốn thao tác khác, trả operations rỗng và message ngắn bằng tiếng Việt.
Máy chủ sẽ kiểm tra và lưu. Không dùng message để báo đã lưu. Với yêu cầu thao tác, để message rỗng.`;

export async function interpretChat(message: string, pending: AssistantOperation[]) {
  const raw = asRecord(await generateStructured(chatInstruction, { message, pending }, chatSchema));
  const operations = Array.isArray(raw.operations)
    ? raw.operations.slice(0, 15).flatMap(value => {
      const item = asRecord(value);
      const entries = Array.isArray(item.fields) ? item.fields.map(asRecord) : [];
      const extracted = Object.fromEntries(entries.flatMap(({ key, value }) => typeof key === 'string' ? [[key, value]] : []));
      const operation = cleanOperation({ kind: item.kind, fields: extracted });
      if (!operation) return [];
      const index = item.pendingIndex;
      const pendingIndex = typeof index === 'number' && Number.isInteger(index) && pending[index]?.kind === operation.kind ? index : undefined;
      if (pendingIndex !== undefined) operation.fields = { ...pending[pendingIndex].fields, ...operation.fields };
      return [{ operation, pendingIndex }];
    })
    : [];
  return { operations, message: typeof raw.message === 'string' ? raw.message.slice(0, 700) : '' };
}
