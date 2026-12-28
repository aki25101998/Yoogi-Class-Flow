import { coachFields, studentFields, type AssistantOperation } from '@/types/class-assistant';
import { asRecord, cleanOperation } from './operations';

export const assistantModelConfigured = () => Boolean(process.env.GEMINI_API_KEY?.trim());

export async function generateStructured(instruction: string, input: unknown, schema: object): Promise<unknown> {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) throw new Error('Chat cần được cấu hình GEMINI_API_KEY trên máy chủ. Bạn vẫn có thể gửi Excel với tên cột thông dụng.');

  const model = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
  if (!/^[\w.-]+$/.test(model)) throw new Error('Tên mô hình Gemini trên máy chủ không hợp lệ.');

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
Máy chủ sẽ kiểm tra và lưu. Không dùng message để báo đã lưu. Với yêu cầu thao tác, để message rỗng.

student: name là họ tên đầy đủ như người dùng ghi, dob là ngày sinh, venue_name là tên cơ sở, class_name là tên lớp, belt_name là cấp đai.
phone là số của học viên, parent_name / parent_phone là của phụ huynh, external_id là mã học viên. Có thể trích xuất email, address, gender, note.
coach: lookup_name, lookup_email, lookup_code định danh HLV hiện tại. Chỉ điền các định danh được cung cấp.
Chỉ cập nhật các trường người dùng trực tiếp yêu cầu: nickname (tên hiển thị tại cơ sở), phone, level, membership_number, dob, gender, address, note, cccd.
Email HLV chỉ dùng để tìm hồ sơ. Nếu người dùng muốn đổi email đăng nhập, chức vụ, quyền hoặc tên tài khoản HLV, hãy trả lời rằng chat có thể cập nhật tên hiển thị và thông tin hồ sơ tại trung tâm.

Giữ nguyên cách viết tên riêng, lớp, cơ sở và các số nhận dạng. Không tự suy đoán ngày sinh, số điện thoại hay bất kỳ dữ liệu còn thiếu nào.
Trả ngày sinh theo ngày/tháng/năm hoặc YYYY-MM-DD khi có đủ ngày, tháng, năm. Bỏ qua trường chưa được cung cấp, không dùng chuỗi trống để xóa dữ liệu.
pending chứa duy nhất các thao tác chưa lưu. Nếu tin nhắn mới rõ ràng bổ sung cho một mục pending, đặt pendingIndex bằng chỉ mục từ 0 của mục đó.
Chỉ trả thông tin mới hoặc được sửa trong tin nhắn hiện tại khi bổ sung. Máy chủ sẽ ghép với thông tin cũ.
Chỉ trả các mục được đề cập trong tin nhắn hiện tại.
Nếu có nhiều mục pending và không rõ tin nhắn đang nói về ai, hỏi lại và trả operations rỗng.
Nếu tin nhắn là yêu cầu nhập hơn 15 hồ sơ, hướng dẫn gửi Excel và trả operations rỗng.`;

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
