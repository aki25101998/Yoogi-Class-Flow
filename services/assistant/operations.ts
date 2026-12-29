import { coachFields, studentFields, type AssistantField, type AssistantOperation } from '@/types/class-assistant';
import { formatTitleCase } from './helpers';

export function normalizeLabel(value: string) {
  return value.trim().toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

const titleCaseFields = new Set<AssistantField>(['name', 'parent_name', 'nickname', 'level']);

export function cleanOperation(value: unknown): AssistantOperation | null {
  const { kind, fields } = asRecord(value);
  if (kind !== 'student' && kind !== 'coach') return null;

  const input = asRecord(fields);
  const cleaned: AssistantOperation['fields'] = {};
  for (const key of kind === 'student' ? studentFields : coachFields) {
    const text = input[key];
    if (typeof text === 'string' && text.trim()) {
      const sliced = text.trim().slice(0, key === 'note' || key === 'address' ? 500 : 254);
      cleaned[key] = titleCaseFields.has(key) ? formatTitleCase(sliced) : sliced;
    }
  }
  return { kind, fields: cleaned };
}

function normalizeDate(value: string) {
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(value);
  const vietnamese = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/.exec(value);
  const parts = iso ? [iso[1], iso[2], iso[3]] : vietnamese ? [vietnamese[3], vietnamese[2], vietnamese[1]] : null;
  if (!parts) return null;

  const [year, month, day] = parts;
  const date = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return null;
  if (Number(year) < 1900 || date > new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date())) return null;
  return date;
}

const phoneLabels = { phone: 'Số điện thoại', parent_phone: 'Số điện thoại phụ huynh' };

export function validateOperation(operation: AssistantOperation): { operation: AssistantOperation; issue?: string } {
  const fields = { ...operation.fields };
  const normalized = { kind: operation.kind, fields };
  if (operation.kind === 'student' && (!fields.name || !fields.dob)) {
    const missing = [!fields.name && 'họ tên', !fields.dob && 'ngày sinh'].filter(Boolean).join(' và ');
    return { operation, issue: `Cho mình xin ${missing} của học viên.` };
  }
  if (operation.kind === 'coach') {
    if (!fields.lookup_code && !fields.lookup_email && !fields.lookup_name) {
      return { operation, issue: 'Cho mình xin mã, email hiện tại hoặc họ tên HLV cần cập nhật.' };
    }
    if (!coachFields.some(key => !key.startsWith('lookup_') && fields[key])) {
      return { operation, issue: 'Bạn muốn cập nhật thông tin nào của HLV?' };
    }
  }

  if (fields.dob) {
    const date = normalizeDate(fields.dob);
    if (!date) return { operation, issue: 'Ngày sinh không hợp lệ. Hãy nhập theo dạng ngày/tháng/năm.' };
    fields.dob = date;
  }

  for (const key of ['phone', 'parent_phone'] as const) {
    const value = fields[key];
    if (!value) continue;
    const phone = value.replace(/[\s.()-]/g, '');
    if (!/^\+?\d{9,15}$/.test(phone)) return { operation, issue: `${phoneLabels[key]} không hợp lệ.` };
    fields[key] = phone;
  }

  for (const key of ['email', 'lookup_email'] as const) {
    const value = fields[key];
    if (!value) continue;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return { operation, issue: 'Email không hợp lệ.' };
    fields[key] = value.toLowerCase();
  }

  if (fields.gender) {
    const genders: Record<string, string> = { nam: 'Nam', male: 'Nam', nu: 'Nữ', female: 'Nữ', khac: 'Khác', other: 'Khác' };
    const gender = genders[normalizeLabel(fields.gender)];
    if (!gender) return { operation, issue: 'Giới tính cần là Nam, Nữ hoặc Khác.' };
    fields.gender = gender;
  }

  return { operation: normalized };
}

export function operationLabel({ kind, fields }: AssistantOperation) {
  return kind === 'student' ? fields.name || 'Học viên' : fields.lookup_name || fields.lookup_code || fields.lookup_email || 'Huấn luyện viên';
}

export function castField(key: string): AssistantField | undefined {
  return [...studentFields, ...coachFields].find(field => field === key);
}
