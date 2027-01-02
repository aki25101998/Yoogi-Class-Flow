import { ImportDefinition } from "../importEngine";
import { ExportDefinition } from "../exportEngine";
import { ExportColumnDef } from "../exportEngine";

export const StudentsImportDef: ImportDefinition = {
  entity: 'students',
  templateSheetName: 'Students',
  identifyBy: ['phone', 'name'], // If they don't have external_id, fallback to phone + name
  fields: [
    {
      key: 'name',
      label: 'Họ tên',
      type: 'string',
      required: true,
      aliases: ['Tên', 'Tên học viên', 'Tên bé', 'Name', 'Full Name', 'Student Name']
    },
    {
      key: 'nickname',
      label: 'Nickname',
      type: 'string',
      aliases: ['Nick name', 'Tên gọi', 'Biệt danh', 'Tên ở nhà', 'Tên thường gọi']
    },
    {
      key: 'gender',
      label: 'Giới tính',
      type: 'enum',
      enumValues: ['Nam', 'Nữ', 'Khác', 'Male', 'Female', 'Other'],
      aliases: ['Giới tính bé', 'Sex']
    },
    {
      key: 'dob',
      label: 'Ngày sinh',
      type: 'date',
      required: true,
      aliases: ['DOB', 'Date of Birth', 'Birth Date', 'Ngày sinh bé']
    },
    {
      key: 'belt_name',
      label: 'Cấp đai',
      type: 'string',
      aliases: ['Đai', 'Đai hiện tại', 'Cấp bậc', 'Belt', 'Rank', 'Cấp']
    },
    {
      key: 'venue_name',
      label: 'Tên địa điểm học',
      type: 'string',
      required: true,
      aliases: ['Địa điểm học', 'Cơ sở', 'Venue', 'Chi nhánh']
    },
    {
      key: 'phone',
      label: 'Số điện thoại',
      type: 'phone',
      aliases: ['SĐT', 'Điện thoại', 'Phone', 'Phone Number']
    },
    {
      key: 'parent_name',
      label: 'Tên phụ huynh',
      type: 'string',
      aliases: ['Phụ huynh']
    },
    {
      key: 'parent_phone',
      label: 'SĐT phụ huynh',
      type: 'phone',
    },
    {
      key: 'external_id',
      label: 'Mã học viên (External ID)',
      type: 'string',
      aliases: ['Mã HV', 'ID', 'Student ID']
    }
  ]
};

export const VenueStudentsImportDef: ImportDefinition = {
  ...StudentsImportDef,
  fields: StudentsImportDef.fields.filter((field) => field.key !== 'venue_name'),
};

export const StudentsExportDef: ExportDefinition = {
  sheetName: 'Danh_Sach_Hoc_Vien',
  filenamePrefix: 'Hoc_Vien',
  columns: [
    { key: 'name', label: 'Họ tên' },
    { key: 'nickname', label: 'Nickname' },
    { key: 'gender', label: 'Giới tính' },
    { key: 'dob', label: 'Ngày sinh' },
    { key: 'belt_name', label: 'Cấp đai', format: (_v, row) => row?.organization_belts?.name || row?.belt_name || '' },
    { key: 'phone', label: 'Số điện thoại' },
    { key: 'parent_name', label: 'Tên phụ huynh' },
    { key: 'parent_phone', label: 'SĐT phụ huynh' },
    { key: 'status', label: 'Trạng thái', format: (v) => v === 'active' ? 'Đang học' : 'Đã nghỉ' },
    { key: 'created_at', label: 'Ngày tạo', format: (v) => v ? new Date(v).toLocaleDateString('vi-VN') : '' }
  ]
};
