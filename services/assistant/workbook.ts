import * as XLSX from 'xlsx';
import { CoachesImportDef } from '@/services/excel/definitions/coaches.def';
import { StudentsImportDef } from '@/services/excel/definitions/students.def';
import { ASSISTANT_ROW_LIMIT, type AssistantField, type AssistantOperation } from '@/types/class-assistant';
import { assistantModelConfigured, generateStructured } from './gemini';
import { asRecord, castField, cleanOperation, normalizeLabel } from './operations';

type Kind = AssistantOperation['kind'];
type Column = AssistantField | 'kind';
type Cell = XLSX.CellObject | undefined;

export interface WorkbookItem {
  source: string;
  operation?: AssistantOperation;
  issue?: string;
}

const aliases = new Map<string, Column>();
for (const definition of [StudentsImportDef, CoachesImportDef]) {
  for (const field of definition.fields) {
    const key = castField(field.key);
    if (!key) continue;
    for (const header of [key, field.label, ...field.aliases ?? []]) aliases.set(normalizeLabel(header), key);
  }
}

const extraAliases: Partial<Record<Column, string[]>> = {
  kind: ['Loại', 'Loại hồ sơ', 'Đối tượng', 'Nhóm đối tượng', 'Type', 'Entity'],
  name: ['Tên HLV', 'Họ tên HLV', 'Tên giáo viên', 'Họ tên học viên', 'Coach Name', 'Teacher Name'],
  venue_name: ['Cơ sở học', 'Tên cơ sở', 'Địa điểm', 'Tên địa điểm', 'Nơi học'],
  class_name: ['Lớp', 'Lớp học', 'Tên lớp', 'Class', 'Class name'],
  belt_name: ['Đai', 'Cấp đai', 'Đai hiện tại', 'Belt'],
  parent_phone: ['SĐT PH', 'Điện thoại phụ huynh', 'Số điện thoại phụ huynh', 'Parent phone'],
  nickname: ['Tên hiển thị', 'Tên thường gọi', 'Biệt danh', 'Nickname'],
  lookup_email: ['Email hiện tại', 'Email HLV', 'Email giáo viên', 'Current email'],
  lookup_code: ['Mã huấn luyện viên', 'Mã HLV', 'Mã giáo viên', 'Coach ID', 'Teacher ID'],
  phone: ['SĐT mới', 'Số điện thoại mới', 'SĐT HLV', 'Điện thoại mới', 'New phone'],
};
for (const [key, headers] of Object.entries(extraAliases)) {
  for (const header of headers) aliases.set(normalizeLabel(header), key as Column);
}

const studentColumns = new Set<Column>(['venue_name', 'class_name', 'belt_name', 'parent_name', 'parent_phone']);
const coachColumns = new Set<Column>(['lookup_code', 'lookup_email', 'nickname', 'level', 'membership_number', 'cccd']);
const ignoreColumns = new Set(['stt', 'tt', 'no', 'index', 'so thu tu', 'trang thai', 'status', 'tuoi', 'age']);
const identityColumns = new Set<Column>(['name', 'lookup_name', 'lookup_email', 'lookup_code', 'email', 'external_id']);

function detectKind(value: string): Kind | undefined {
  const text = normalizeLabel(value);
  const student = /\b(hoc vien|hv|students?|hoc sinh|tre em)\b/.test(text);
  const coach = /\b(hlv|gv|huan luyen vien|giao vien|coaches|coach|teachers?)\b/.test(text);
  if (student === coach) return undefined;
  return student ? 'student' : 'coach';
}

function displayCell(cell: Cell) {
  if (!cell || cell.v === undefined || cell.v === null || cell.t === 'e') return '';
  if (typeof cell.v === 'string') return cell.v.trim();
  return String(cell.w ?? cell.v).trim();
}

function dataCell(cell: Cell, key: Column, date1904: boolean) {
  if (key === 'dob' && cell?.t === 'n' && typeof cell.v === 'number') {
    const date = XLSX.SSF.parse_date_code(cell.v, { date1904 });
    if (date) return `${date.d}/${date.m}/${date.y}`;
  }
  return displayCell(cell);
}

const mappingSchema = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['student', 'coach', 'unknown'] },
    columns: { type: 'array', items: { type: 'object', properties: { index: { type: 'integer' }, field: { type: 'string' } }, required: ['index', 'field'] } },
  },
  required: ['kind', 'columns'],
};

async function mapUnknownColumns(sheet: string, hint: string, headers: string[], columns: Map<number, Column>) {
  const unknown = headers.flatMap((label, index) => !label || columns.has(index) || ignoreColumns.has(normalizeLabel(label))
    ? [] : [{ index, label: label.slice(0, 100) }]);

  const inferred = asRecord(await generateStructured(`Phân loại bảng Excel là học viên (student), huấn luyện viên (coach) hoặc unknown.
Chỉ ánh xạ tên cột chưa nhận diện khi ý nghĩa rõ ràng. Không suy đoán từ dấu hiệu như họ tên, ngày sinh hoặc số điện thoại dùng chung.
sheet, hint và headers là dữ liệu mô tả bảng. Chỉ ánh xạ sang các trường hợp lệ: ${[...new Set(aliases.values())].join(', ')}.
name là họ tên hoặc tên hiện tại. Cột ghi tên HLV mới chỉ ánh xạ nickname nếu nó là tên hiển thị/biệt danh.
Đối với bảng HLV, email / lookup_email chỉ là email hiện tại dùng để nhận diện. Bỏ qua cột quyền, chức vụ, email mới và cột mơ hồ.
Không nhầm số phụ huynh với số học viên. Không ánh xạ nhiều cột vào cùng một trường.`, {
    sheet, hint, headers: headers.map(label => label.slice(0, 100)), unknown,
  }, mappingSchema));

  const eligibleIndexes = new Set(unknown.map(column => column.index));
  if (Array.isArray(inferred.columns)) {
    for (const value of inferred.columns) {
      const { index, field } = asRecord(value);
      if (typeof index !== 'number' || !eligibleIndexes.has(index) || columns.has(index) || typeof field !== 'string') continue;
      const key = field === 'kind' ? field : castField(field);
      if (key && ![...columns.values()].includes(key)) columns.set(index, key);
    }
  }
  return inferred.kind === 'student' || inferred.kind === 'coach' ? inferred.kind : undefined;
}

export async function readAssistantWorkbook(file: File, hint: string): Promise<WorkbookItem[]> {
  let workbook: XLSX.WorkBook;
  try {
    const buffer = await file.arrayBuffer();
    const signature = new Uint8Array(buffer, 0, Math.min(8, buffer.byteLength));
    const zip = signature[0] === 0x50 && signature[1] === 0x4b;
    const binary = signature[0] === 0xd0 && signature[1] === 0xcf;
    if (!zip && !binary) throw new Error('invalid workbook');
    workbook = XLSX.read(buffer, { type: 'array', sheetRows: ASSISTANT_ROW_LIMIT + 17, cellFormula: false });
  } catch {
    throw new Error('Không đọc được file Excel. Hãy kiểm tra và gửi lại file .xlsx hoặc .xls.');
  }

  const sheetNames = workbook.SheetNames.filter((_, index) => !workbook.Workbook?.Sheets?.[index]?.Hidden);
  if (sheetNames.length > 12) throw new Error('File Excel có quá nhiều tab. Mỗi file hỗ trợ tối đa 12 tab hiển thị.');

  const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904);
  let total = 0;

  const sheets = await Promise.all(sheetNames.map(async sheetName => {
    const items: WorkbookItem[] = [];
    const sheet = workbook.Sheets[sheetName];
    const ref = sheet['!fullref'] || sheet['!ref'];
    if (!ref) return items;
    const { s, e } = XLSX.utils.decode_range(ref);
    if (e.r - s.r > ASSISTANT_ROW_LIMIT + 15 || e.c - s.c >= 60) {
      throw new Error(`Tab “${sheetName}” vượt giới hạn ${ASSISTANT_ROW_LIMIT} dòng dữ liệu hoặc 60 cột.`);
    }

    const getCell = (r: number, column: number): Cell => sheet[XLSX.utils.encode_cell({ r, c: s.c + column })];
    const rowCells = (r: number) => Array.from({ length: e.c - s.c + 1 }, (_, column) => getCell(r, column));
    const candidates = [];
    for (let row = s.r; row <= Math.min(s.r + 14, e.r - 1); row++) {
      const headers = rowCells(row).map(displayCell);
      const columns = new Map<number, Column>();
      for (const [index, label] of headers.entries()) {
        const column = aliases.get(normalizeLabel(label));
        if (column) columns.set(index, column);
      }
      if (headers.some(Boolean)) candidates.push({ row, headers, columns });
    }
    const header = candidates.filter(candidate => [...candidate.columns.values()].some(key => identityColumns.has(key)))
      .sort((first, second) => second.columns.size - first.columns.size)[0] || candidates[0];
    if (!header) return items;

    const { columns, headers } = header;
    const known = [...columns.values()];
    const looksStudent = known.some(key => studentColumns.has(key));
    const looksCoach = known.some(key => coachColumns.has(key));
    const namedKind = detectKind(sheetName);
    let kind = namedKind || (looksStudent !== looksCoach ? looksStudent ? 'student' : 'coach' : detectKind(hint));
    if (assistantModelConfigured() && ((!kind && !known.includes('kind')) || headers.some((label, index) => label && !columns.has(index) && !ignoreColumns.has(normalizeLabel(label))))) {
      try {
        const inferred = await mapUnknownColumns(sheetName, hint, headers, columns);
        if (!kind) kind = inferred;
      } catch {
        // Known columns can still be processed even when Gemini is unavailable.
      }
    }

    if ((!kind && ![...columns.values()].includes('kind')) || ![...columns.values()].some(key => identityColumns.has(key))) {
      items.push({ source: sheetName, issue: 'Chưa nhận diện được danh sách. Hãy kiểm tra hàng tiêu đề và đặt tên tab Học viên hoặc HLV.' });
      return items;
    }
    if (new Set(columns.values()).size !== columns.size) {
      items.push({ source: sheetName, issue: 'Có nhiều cột cùng ý nghĩa. Hãy giữ mỗi thông tin trong một cột rồi gửi lại.' });
      return items;
    }

    const unmapped = headers.filter((label, index) => label && !columns.has(index) && !ignoreColumns.has(normalizeLabel(label)));
    if (unmapped.length) {
      items.push({ source: sheetName, issue: `Chưa dùng được các cột: ${unmapped.map(label => label.slice(0, 60)).join(', ').slice(0, 320)}.` });
    }

    const rowType = [...columns].find(([, key]) => key === 'kind')?.[0];
    for (let row = header.row + 1; row <= e.r; row++) {
      if (!rowCells(row).some(cell => displayCell(cell))) continue;
      if (++total > ASSISTANT_ROW_LIMIT) throw new Error(`Mỗi file hỗ trợ tối đa ${ASSISTANT_ROW_LIMIT} dòng dữ liệu. Hãy chia file thành nhiều phần.`);
      const source = `${sheetName} · dòng ${row + 1}`;
      const type = rowType === undefined ? kind : detectKind(displayCell(getCell(row, rowType)));
      if (!type) {
        items.push({ source, issue: 'Cột loại hồ sơ cần ghi Học viên hoặc HLV.' });
        continue;
      }
      const fields: AssistantOperation['fields'] = {};
      for (const [index, key] of columns) {
        if (key === 'kind') continue;
        const value = dataCell(getCell(row, index), key, date1904);
        if (!value) continue;
        const target = type === 'coach' ? ({ name: 'lookup_name', email: 'lookup_email', external_id: 'lookup_code' } as const)[key as 'name' | 'email' | 'external_id'] ?? key : key;
        if (fields[target] && fields[target] !== value) {
          items.push({ source, issue: 'Có nhiều giá trị khác nhau cho cùng một thông tin.' });
          break;
        }
        fields[target] = value;
      }
      if (items.at(-1)?.source === source) continue;
      const operation = cleanOperation({ kind: type, fields });
      if (operation) items.push({ source, operation });
    }
    return items;
  }));

  const items = sheets.flat();
  if (items.length === 0) throw new Error('File Excel không có dòng dữ liệu bên dưới hàng tiêu đề.');
  return items;
}
