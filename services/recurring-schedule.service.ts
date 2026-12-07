import { revalidatePath } from 'next/cache';
import { createClient } from '@/utils/supabase/server';
import { hasWorkspacePermission } from '@/utils/auth/workspace-permissions';
import { getCurrentOrganizationContext } from '@/services/organization.service';

function refreshSchedules() {
  for (const path of ['/training', '/schedule', '/dashboard', '/my-schedule', '/my-checkin', '/attendance']) revalidatePath(path);
}

export async function saveRecurringSchedule(input: {
  scheduleId?: string;
  classId?: string;
  venueId?: string;
  days: number[];
  start: string;
  end: string;
  coaches?: string[];
  effectiveFrom?: string;
  effectiveUntil?: string;
  keepDates?: boolean;
}) {
  const context = await getCurrentOrganizationContext();
  if (!context?.organization || !hasWorkspacePermission(context, 'manage_schedule')) {
    return { success: false, error: 'Bạn không có quyền quản lý lịch dạy.' };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc('save_recurring_schedule', {
    p_org_id: context.organization.id, p_schedule_id: input.scheduleId ?? null, p_class_id: input.classId ?? null,
    p_venue_id: input.venueId ?? null, p_days: input.days, p_start: input.start, p_end: input.end,
    p_coaches: input.coaches ?? null, p_effective_from: input.effectiveFrom || null, p_effective_until: input.effectiveUntil || null,
    p_keep_dates: input.keepDates ?? false,
  });
  if (error) return { success: false, error: error.code === 'P0001' ? error.message : 'Không lưu được lịch dạy. Vui lòng kiểm tra và thử lại.' };
  refreshSchedules();
  return { success: true };
}

export async function archiveRecurringSchedule(id: string) {
  const context = await getCurrentOrganizationContext();
  if (!context?.organization || !hasWorkspacePermission(context, 'manage_schedule')) {
    return { success: false, error: 'Bạn không có quyền quản lý lịch dạy.' };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc('archive_recurring_schedule', { p_org_id: context.organization.id, p_schedule_id: id });
  if (error) return { success: false, error: error.code === 'P0001' ? error.message : 'Không lưu được thay đổi lịch dạy.' };
  refreshSchedules();
  return { success: true };
}
