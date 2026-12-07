'use server';

import { revalidatePath } from 'next/cache';
import { getCurrentOrganizationContext } from '@/services/organization.service';
import { getSessionsForDate, getSessionsForDates, type ClassSession } from '@/services/session.service';
import { hasWorkspacePermission } from '@/utils/auth/workspace-permissions';
import { addBusinessDays } from '@/utils/date';
import { createClient } from '@/utils/supabase/server';

function refreshSessionPages() {
  for (const path of ['/dashboard', '/my-checkin', '/my-schedule', '/my-attendance', '/my-earnings', '/schedule', '/attendance', '/coach-attendance']) {
    revalidatePath(path);
  }
}

export async function fetchTodaySessionsAction(dateStr: string, coachId?: string): Promise<ClassSession[]> {
  const context = await getCurrentOrganizationContext();
  if (!context?.organization || !context.membership) return [];

  const canViewRoster = hasWorkspacePermission(context, 'manage_schedule') || hasWorkspacePermission(context, 'manage_attendance');
  const filter = canViewRoster ? coachId : context.coach?.id;
  if (!canViewRoster && !filter) return [];
  return getSessionsForDate(context.organization.id, dateStr, filter);
}

export async function fetchMyWeeklySessionsAction(weekStart: string): Promise<ClassSession[]> {
  const context = await getCurrentOrganizationContext();
  if (!context?.organization || !context.coach?.id || !/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) return [];
  const days = Array.from({ length: 7 }, (_, index) => addBusinessDays(weekStart, index));
  return getSessionsForDates(context.organization.id, days, context.coach.id);
}

async function changeOccurrence(
  operation: 'cancel' | 'substitute', classId: string, date: string, scheduleId: string | undefined,
  sessionId: string | undefined, replacement: string | null, reason: string,
) {
  const context = await getCurrentOrganizationContext();
  if (!context?.organization || !hasWorkspacePermission(context, 'manage_schedule')) {
    return { success: false, error: 'Bạn không có quyền quản lý lịch dạy.' };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc('change_class_occurrence', {
    p_org_id: context.organization.id,
    p_class_id: classId,
    p_date: date,
    p_schedule_id: scheduleId || null,
    p_session_id: sessionId || null,
    p_operation: operation,
    p_replacement: replacement,
    p_reason: reason,
  });
  if (error) return { success: false, error: error.code === 'P0001' ? error.message : 'Không thể cập nhật ca dạy. Vui lòng thử lại.' };

  refreshSessionPages();
  return { success: true };
}

export async function cancelSessionAction(classId: string, date: string, scheduleId: string | undefined, sessionId: string | undefined, reason: string) {
  return changeOccurrence('cancel', classId, date, scheduleId, sessionId, null, reason);
}

export async function overrideCoachAction(classId: string, date: string, newCoachId: string, scheduleId: string | undefined, sessionId: string | undefined, reason: string) {
  return changeOccurrence('substitute', classId, date, scheduleId, sessionId, newCoachId, reason);
}

export async function recordCoachAttendanceAction(
  classId: string, date: string, operation: 'check_in' | 'check_out', scheduleId?: string, sessionId?: string,
) {
  const context = await getCurrentOrganizationContext();
  if (!context?.organization || !context.coach?.id) {
    return { success: false, error: 'Tài khoản chưa có hồ sơ HLV trong tổ chức này.' };
  }

  const supabase = await createClient();
  const startedAt = Date.now();
  const { data, error } = await supabase.rpc('record_coach_attendance', {
    p_org_id: context.organization.id,
    p_class_id: classId,
    p_date: date,
    p_schedule_id: scheduleId || null,
    p_session_id: sessionId || null,
    p_operation: operation,
  });
  console.info('coach_attendance.record', {
    operation, durationMs: Date.now() - startedAt,
    outcome: error?.code === 'P0001' ? 'rejected' : error || !data ? 'failed' : 'saved',
  });
  if (error || !data) {
    return { success: false, error: error?.code === 'P0001' ? error.message : 'Chưa xác nhận được chấm công. Vui lòng thử lại.' };
  }

  refreshSessionPages();
  return { success: true, data };
}

export async function requestCoachAttendanceAction(classId: string, date: string, reason: string, scheduleId?: string, sessionId?: string) {
  const context = await getCurrentOrganizationContext();
  if (!context?.organization || !context.coach?.id) return { success: false, error: 'Tài khoản chưa có hồ sơ HLV.' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('request_coach_attendance', {
    p_org_id: context.organization.id, p_class_id: classId, p_date: date,
    p_schedule_id: scheduleId ?? null, p_session_id: sessionId ?? null, p_reason: reason,
  });
  if (error) return { success: false, error: error.code === 'P0001' ? error.message : 'Không gửi được yêu cầu. Vui lòng thử lại.' };
  refreshSessionPages();
  return { success: true };
}

export async function reviewCoachAttendanceAction(input: {
  assignmentId: string;
  revision: number;
  decision: 'approve' | 'reject';
  outcome: 'checked_in' | 'absent' | 'excused';
  checkIn?: string;
  checkOut?: string;
  reason: string;
}) {
  const context = await getCurrentOrganizationContext();
  if (!context?.organization || !hasWorkspacePermission(context, 'manage_attendance')) {
    return { success: false, error: 'Bạn không có quyền duyệt công.' };
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc('review_coach_attendance', {
    p_org_id: context.organization.id, p_assignment_id: input.assignmentId, p_revision: input.revision,
    p_decision: input.decision, p_outcome: input.outcome, p_check_in: input.checkIn ?? null,
    p_check_out: input.checkOut ?? null, p_reason: input.reason,
  });
  if (error) return { success: false, error: error.code === 'P0001' ? error.message : 'Không lưu được kết quả duyệt. Vui lòng thử lại.' };
  refreshSessionPages();
  return { success: true };
}

export async function prepareCoachAttendanceAction(classId: string, date: string, scheduleId: string) {
  const context = await getCurrentOrganizationContext();
  if (!context?.organization || !hasWorkspacePermission(context, 'manage_attendance')) {
    return { success: false, error: 'Bạn không có quyền quản lý công.' };
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc('prepare_coach_attendance', {
    p_org_id: context.organization.id, p_class_id: classId, p_date: date, p_schedule_id: scheduleId,
  });
  if (error) return { success: false, error: error.code === 'P0001' ? error.message : 'Không tạo được ca. Vui lòng thử lại.' };
  refreshSessionPages();
  return { success: true };
}

export async function createExtraOccurrenceAction(input: {
  classId: string; date: string; start: string; end: string; coaches: string[]; requestId: string; reason: string;
  previous?: { date: string; scheduleId?: string; sessionId?: string };
}) {
  const context = await getCurrentOrganizationContext();
  if (!context?.organization || !hasWorkspacePermission(context, 'manage_schedule')) {
    return { success: false, error: 'Bạn không có quyền quản lý lịch dạy.' };
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc('create_extra_class_occurrence', {
    p_org_id: context.organization.id, p_class_id: input.classId, p_date: input.date, p_start: input.start, p_end: input.end,
    p_coaches: input.coaches, p_request_id: input.requestId, p_reason: input.reason,
    p_previous_date: input.previous?.date ?? null, p_previous_schedule: input.previous?.scheduleId ?? null,
    p_previous_session: input.previous?.sessionId ?? null,
  });
  if (error) return { success: false, error: error.code === 'P0001' ? error.message : 'Không lưu được ca dạy. Vui lòng thử lại.' };
  refreshSessionPages();
  return { success: true };
}
