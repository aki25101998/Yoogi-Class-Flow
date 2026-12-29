import { createHash } from 'node:crypto';

export const BUSINESS_TIMEZONE = 'Asia/Ho_Chi_Minh';
export const DAY_LABELS = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'] as const;

export function normalizeText(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function normalizePlaceKey(value: string): string {
  return normalizeText(value).replace(/^(co so|chi nhanh|lop|dai)\s+/, '').trim();
}

function hasBasicVowel(word: string): boolean {
  return /[aeiouy]/i.test(word.normalize('NFD').replace(/\p{Diacritic}/gu, ''));
}

export function formatTitleCase(value: string): string {
  const cleaned = value.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  const wholeHasLower = /\p{Ll}/u.test(cleaned);
  return cleaned
    .split(' ')
    .map(token => token.split(/([-/()])/).map(part => {
      if (!part || /^[-/()]+$/.test(part)) return part;
      const isAllUpper = /\p{Lu}/u.test(part) && !/\p{Ll}/u.test(part);
      const lettersOnly = part.replace(/[^\p{L}]/gu, '');
      // Keep acronyms/codes (AGK, HLV, Q6, TP.HCM, VIP) when mixed with lowercase text or clearly abbreviated.
      if (
        isAllUpper
        && (
          wholeHasLower
          || !hasBasicVowel(lettersOnly)
          || part.includes('.')
          || /\d/.test(part)
          || !cleaned.includes(' ')
        )
      ) {
        return part;
      }
      const chars = Array.from(part);
      const firstLetterIdx = chars.findIndex(ch => /\p{L}/u.test(ch));
      if (firstLetterIdx === -1) return part;
      const lower = chars.map(ch => ch.toLocaleLowerCase('vi-VN'));
      lower[firstLetterIdx] = lower[firstLetterIdx].toLocaleUpperCase('vi-VN');
      return lower.join('');
    }).join(''))
    .join(' ');
}

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function normalizeDateString(value: string): string | null {
  const trimmed = value.trim();
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(trimmed);
  const vn = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(trimmed);
  const parts = iso ? [iso[1], iso[2], iso[3]] : vn ? [vn[3], vn[2], vn[1]] : null;
  if (!parts) return null;

  const [year, month, day] = parts;
  const date = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return null;
  return date;
}

export function normalizeBirthDate(value: string): string | null {
  const date = normalizeDateString(value);
  if (!date) return null;
  const year = Number(date.slice(0, 4));
  const today = getTodayBusinessDate();
  if (year < 1900 || date > today) return null;
  return date;
}

export function isValidMonth(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value.trim());
}

export function normalizeTime(value: string): string | null {
  const trimmed = value.trim().toLowerCase().replace(/\s+/g, '');
  const match = /^(\d{1,2})(?::|h|g)(\d{2})?$/.exec(trimmed);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2] ?? '0');
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export function normalizeVietnameseDayOfWeek(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 6) return value;
  if (typeof value !== 'string') return null;
  const key = normalizeText(value);
  if (/^[0-6]$/.test(key)) return Number(key);
  const map: Record<string, number> = {
    'cn': 0, 'chu nhat': 0, 'sun': 0, 'sunday': 0,
    't2': 1, 'thu 2': 1, 'thu hai': 1, 'mon': 1, 'monday': 1,
    't3': 2, 'thu 3': 2, 'thu ba': 2, 'tue': 2, 'tuesday': 2,
    't4': 3, 'thu 4': 3, 'thu tu': 3, 'wed': 3, 'wednesday': 3,
    't5': 4, 'thu 5': 4, 'thu nam': 4, 'thu': 4, 'thursday': 4,
    't6': 5, 'thu 6': 5, 'thu sau': 5, 'fri': 5, 'friday': 5,
    't7': 6, 'thu 7': 6, 'thu bay': 6, 'sat': 6, 'saturday': 6,
  };
  return Object.hasOwn(map, key) ? map[key] : null;
}

export function normalizePhone(value: string): string | null {
  const cleaned = value.replace(/[\s.()-]/g, '');
  return /^\+?\d{9,15}$/.test(cleaned) ? cleaned : null;
}

export function normalizeEmail(value: string): string | null {
  const cleaned = value.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned) ? cleaned : null;
}

export function formatVnd(amount: number): string {
  return `${Math.round(Number(amount) || 0).toLocaleString('vi-VN')} đ`;
}

export function formatDayList(days: number[]): string {
  return days.map(day => DAY_LABELS[day] ?? `Ngày ${day}`).join(', ');
}

export function getTodayBusinessDate(): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: BUSINESS_TIMEZONE }).format(new Date());
}

export function getCurrentBusinessDateTime(): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: BUSINESS_TIMEZONE,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', weekday: 'long',
  }).format(new Date());
}

export function validateBankSettingsInput(
  input: {
    bank_bin: string;
    bank_account_number: string;
    bank_account_name: string;
  },
  findBankByBin: (bin: string) => { shortName: string; name: string } | undefined,
) {
  const bin = input.bank_bin.trim();
  const bank = findBankByBin(bin);
  if (!bank) {
    return { valid: false as const, error: 'Mã BIN ngân hàng không nằm trong danh mục hỗ trợ (VIETNAM_BANKS).' };
  }
  const accountNumber = input.bank_account_number.replace(/[\s-]+/g, '').trim();
  if (!/^\d{6,20}$/.test(accountNumber)) {
    return { valid: false as const, error: 'Số tài khoản phải gồm 6 đến 20 chữ số.' };
  }
  const accountName = input.bank_account_name.trim().toUpperCase();
  if (!accountName || accountName.length > 100) {
    return { valid: false as const, error: 'Tên chủ tài khoản không được để trống (tối đa 100 ký tự).' };
  }
  return {
    valid: true as const,
    data: {
      bank_bin: bin,
      bank_name: `${bank.shortName} - ${bank.name}`,
      bank_account_number: accountNumber,
      bank_account_name: accountName,
    },
  };
}

export function deterministicUuid(seed: string): string {
  const hash = createHash('sha256').update(seed).digest();
  hash[6] = (hash[6] & 0x0f) | 0x40;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function truncateList<T>(items: T[], max = 30): { items: T[]; total: number; truncated: boolean } {
  return {
    items: items.slice(0, max),
    total: items.length,
    truncated: items.length > max,
  };
}

export function safeErrorMessage(error: unknown, fallback = 'Không thể hoàn thành thao tác.'): string {
  if (error && typeof error === 'object') {
    const pgError = error as { code?: string; message?: string };
    if (pgError.code === 'P0001' && pgError.message) return pgError.message;
    if (pgError.code === '42501') return 'Bạn không có quyền thực hiện thao tác này.';
    if (pgError.code === '23505') return 'Dữ liệu bị trùng lặp trong hệ thống.';
    if (pgError.code === '23503') return 'Dữ liệu liên quan không tồn tại hoặc không cùng trung tâm.';
    if (pgError.message && error instanceof Error) return pgError.message;
  }
  return fallback;
}
