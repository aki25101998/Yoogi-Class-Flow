'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/utils/supabase/server';
import { getCurrentOrganizationContext } from '@/services/organization.service';

type StudentAttendanceRecord = { student_id: string; status: string; note?: string };

export async function saveAttendanceAction(sessionId: string, records: StudentAttendanceRecord[]) {
  const context = await getCurrentOrganizationContext();
  if (!context?.organization) return { success: false, error: 'Bạn chưa chọn tổ chức.' };
  if (!sessionId) return { success: false, error: 'Hãy chọn ca dạy đã được tạo.' };
  if (!Array.isArray(records) || records.length === 0) return { success: false, error: 'Không có dữ liệu điểm danh.' };

  const supabase = await createClient();
  const { error } = await supabase.rpc('save_student_attendance', {
    p_organization_id: context.organization.id,
    p_session_id: sessionId,
    p_records: records,
  });
  if (error) return { success: false, error: error.code === 'P0001' ? error.message : 'Không lưu được điểm danh. Vui lòng thử lại.' };

  for (const path of ['/attendance', '/dashboard', '/my-attendance', '/payroll']) revalidatePath(path);
  return { success: true };
}
