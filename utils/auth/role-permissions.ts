interface PermissionGroup {
  title: string;
  icon: string;
  permissions: { key: string; label: string; description: string }[];
}

export const PERMISSION_GROUPS: PermissionGroup[] = [
  {
    title: 'Vận hành & Đào tạo',
    icon: 'school',
    permissions: [
      { key: 'manage_coaches', label: 'Huấn luyện viên', description: 'Xem, thêm mới, quản lý hồ sơ HLV' },
      { key: 'manage_students', label: 'Học viên', description: 'Quản lý học viên, thêm mới và phân lớp' },
      { key: 'manage_venues', label: 'Cơ sở & Lớp học', description: 'Quản lý chi nhánh đào tạo và danh sách lớp' }
    ]
  },
  {
    title: 'Lịch dạy & Điểm danh',
    icon: 'calendar_month',
    permissions: [
      { key: 'manage_schedule', label: 'Lịch dạy tuần', description: 'Xếp lịch, điều phối ca dạy và phân công HLV' },
      { key: 'manage_attendance', label: 'Quản lý điểm danh', description: 'Xem, sửa điểm danh và duyệt buổi học' }
    ]
  },
  {
    title: 'Tài chính & Lương',
    icon: 'payments',
    permissions: [
      { key: 'view_payroll', label: 'Xem bảng lương HLV', description: 'Xem bảng lương và phiếu lương' },
      { key: 'manage_payroll', label: 'Quản lý kỳ lương', description: 'Tính bản nháp và chốt kỳ lương' },
      { key: 'pay_payroll', label: 'Ghi nhận chi lương', description: 'Ghi nhận khoản đã chi và tạo bút toán sổ quỹ' },
      { key: 'manage_tuition', label: 'Học phí', description: 'Quản lý đợt thu phí, thu tiền và công nợ' },
      { key: 'manage_finance', label: 'Sổ quỹ thu chi', description: 'Ghi chép thu chi và xem báo cáo dòng tiền' }
    ]
  },
  {
    title: 'Hệ thống & Cài đặt',
    icon: 'admin_panel_settings',
    permissions: [
      { key: 'manage_members', label: 'Đội ngũ & Phân quyền', description: 'Mời thành viên, chỉnh sửa vai trò và phân quyền' },
      { key: 'manage_settings', label: 'Cài đặt trung tâm', description: 'Cấu hình trung tâm, cấp đai và phiên bản' }
    ]
  }
];

export const ROLE_PERMISSION_KEYS = PERMISSION_GROUPS.flatMap(g => g.permissions.map(p => p.key));
