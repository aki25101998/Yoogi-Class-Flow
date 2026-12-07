import { createClient } from '@/utils/supabase/server';
import { parseBusinessDate } from '@/utils/date';
import { belongsToSchedule, isScheduleEffective } from '@/utils/session-matching';
import { recordedSessionSelect, recurringScheduleSelect, sessionCoachNameSelect } from '@/utils/session-selects';

type SessionStatus = 'pending' | 'scheduled' | 'checked_in' | 'cancelled' | 'approved' | 'rejected' | 'paid' | 'absent' | 'excused' | 'replaced';

export interface SessionCoach {
  coachId: string;
  coachName: string;
  status: SessionStatus;
  isSubstitute?: boolean;
  checkInTime?: string;
  checkOutTime?: string;
  assignmentId?: string;
  approvalStatus?: string;
  revision?: number;
  lateMinutes?: number;
  earlyLeaveMinutes?: number;
  requestReason?: string;
}

export interface ClassSession {
  isVirtual: boolean;
  sessionId?: string;
  classId: string;
  className: string;
  originalCoachId: string;
  currentCoachId: string;
  originalCoachName: string;
  currentCoachName: string;
  venueId: string;
  venueName: string;
  date: string;
  startTime: string;
  endTime: string;
  status: SessionStatus;
  checkInTime?: string;
  checkOutTime?: string;
  scheduleId?: string;
  studentsMarked: boolean;
  coaches: SessionCoach[];
}

type CoachRelation = { organization_members: { profiles: { name: string } | null } | null } | null;
type Assignment = { coach_id: string; coaches: CoachRelation };
type RecordedAssignment = Assignment & {
  id: string;
  status: SessionStatus;
  is_substitute: boolean;
  removed_at: string | null;
  check_in_at: string | null;
  check_out_at: string | null;
  approval_status: string;
  revision: number;
  late_minutes: number;
  early_leave_minutes: number;
  request_reason: string | null;
};

interface ScheduleRow {
  id: string;
  class_id: string;
  coach_id: string | null;
  venue_id: string | null;
  start_time: string | null;
  end_time: string | null;
  effective_from: string | null;
  effective_until: string | null;
  day_of_week: number;
  venue_classes: { name: string; class_coaches: Assignment[] } | null;
  coaches: CoachRelation;
  venues: { name: string } | null;
  schedule_coaches: Assignment[];
}

interface SessionRow {
  id: string;
  date: string;
  class_id: string;
  coach_id: string | null;
  original_coach_id: string | null;
  schedule_id: string | null;
  start_time: string | null;
  end_time: string | null;
  status: SessionStatus;
  check_in_time: string | null;
  attendance_revision: number;
  venue_classes: { name: string; venue_id: string; venues: { name: string } | null } | null;
  session_coaches: RecordedAssignment[];
}

function coachName(coach: CoachRelation | undefined): string {
  return coach?.organization_members?.profiles?.name ?? '';
}

function toOccurrence(
  date: string, schedule: ScheduleRow | undefined, record: SessionRow | undefined,
  coachNames: ReadonlyMap<string, string>, filterCoachId?: string,
): ClassSession {
  const planned = schedule?.schedule_coaches.length ? schedule.schedule_coaches
    : schedule?.coach_id ? [{ coach_id: schedule.coach_id, coaches: schedule.coaches }]
    : schedule?.venue_classes?.class_coaches ?? [];

  const coaches: SessionCoach[] = record ? record.session_coaches.map(assignment => ({
    coachId: assignment.coach_id,
    coachName: coachName(assignment.coaches),
    status: assignment.removed_at ? 'replaced' : assignment.status,
    isSubstitute: assignment.is_substitute,
    checkInTime: assignment.check_in_at ?? undefined,
    checkOutTime: assignment.check_out_at ?? undefined,
    assignmentId: assignment.id,
    approvalStatus: assignment.approval_status,
    revision: assignment.revision,
    lateMinutes: assignment.late_minutes,
    earlyLeaveMinutes: assignment.early_leave_minutes,
    requestReason: assignment.request_reason ?? undefined,
  })) : planned.map(assignment => ({ coachId: assignment.coach_id, coachName: coachName(assignment.coaches), status: 'pending' }));

  if (record?.coach_id && !coaches.some(coach => coach.coachId === record.coach_id)) {
    coaches.push({ coachId: record.coach_id, coachName: coachNames.get(record.coach_id) ?? '', status: record.status });
  }

  const currentCoachId = record ? record.coach_id ?? '' : schedule?.coach_id ?? coaches[0]?.coachId ?? '';
  const originalCoachId = record?.original_coach_id ?? currentCoachId;
  const own = coaches.find(coach => coach.coachId === filterCoachId);
  const sessionStatus = record?.status ?? 'pending';
  const historicalPayroll = filterCoachId === record?.coach_id && ['approved', 'paid', 'rejected'].includes(sessionStatus);
  const status = sessionStatus === 'cancelled' || historicalPayroll ? sessionStatus : own?.status ?? sessionStatus;

  return {
    isVirtual: !record,
    sessionId: record?.id,
    scheduleId: record?.schedule_id ?? schedule?.id,
    classId: record?.class_id ?? schedule?.class_id ?? '',
    className: record?.venue_classes?.name ?? schedule?.venue_classes?.name ?? '',
    venueId: record?.venue_classes?.venue_id ?? schedule?.venue_id ?? '',
    venueName: record?.venue_classes?.venues?.name ?? schedule?.venues?.name ?? '',
    originalCoachId,
    originalCoachName: coaches.find(coach => coach.coachId === originalCoachId)?.coachName || coachNames.get(originalCoachId) || '',
    currentCoachId,
    currentCoachName: coaches.filter(coach => coach.status !== 'replaced').map(coach => coach.coachName).filter(Boolean).join(', '),
    date,
    startTime: record?.start_time ?? schedule?.start_time ?? '',
    endTime: record?.end_time ?? schedule?.end_time ?? '',
    status,
    checkInTime: filterCoachId ? own?.checkInTime : record?.check_in_time ?? undefined,
    checkOutTime: own?.checkOutTime,
    studentsMarked: (record?.attendance_revision ?? 0) > 0,
    coaches,
  };
}

export async function getSessionsForDate(organizationId: string, date: string, filterCoachId?: string): Promise<ClassSession[]> {
  return getSessionsForDates(organizationId, [date], filterCoachId);
}

export async function getSessionsForDates(organizationId: string, dates: string[], filterCoachId?: string): Promise<ClassSession[]> {
  const days = dates.flatMap(date => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
    const weekday = parseBusinessDate(date).getDay();
    return Number.isInteger(weekday) ? [{ date, weekday }] : [];
  });
  if (days.length === 0) return [];
  const supabase = await createClient();

  const [schedulesResult, recordsResult] = await Promise.all([
    supabase.from('schedules').select(recurringScheduleSelect)
      .eq('organization_id', organizationId).eq('status', 'active').in('day_of_week', days.map(day => day.weekday)),
    supabase.from('class_sessions').select(recordedSessionSelect)
      .eq('organization_id', organizationId).in('date', days.map(day => day.date)),
  ]);

  const readError = schedulesResult.error ?? recordsResult.error;
  if (readError) {
    const table = schedulesResult.error ? 'schedules' : 'class_sessions';
    console.error('session.read', { table, code: readError.code, message: readError.message });
    throw new Error('Không tải được ca dạy.');
  }
  const schedules = (schedulesResult.data ?? []) as unknown as ScheduleRow[];
  const records = (recordsResult.data ?? []) as unknown as SessionRow[];
  const coachNames = new Map<string, string>();
  for (const record of records) {
    for (const assignment of record.session_coaches) {
      const name = coachName(assignment.coaches);
      if (name) coachNames.set(assignment.coach_id, name);
    }
  }
  const missingCoachIds = new Set<string>();
  for (const record of records) {
    for (const id of [record.coach_id, record.original_coach_id]) {
      if (id && !coachNames.has(id)) missingCoachIds.add(id);
    }
  }
  if (missingCoachIds.size) {
    const result = await supabase.from('coaches').select(sessionCoachNameSelect)
      .eq('organization_id', organizationId).in('id', [...missingCoachIds]);
    if (result.error) {
      console.warn('session.coach_names', { code: result.error.code, message: result.error.message });
    } else {
      for (const coach of result.data) {
        const name = coachName(coach as unknown as CoachRelation);
        if (name) coachNames.set(coach.id, name);
      }
    }
  }
  const scheduled = new Map(schedules.map(schedule => [schedule.id, schedule]));
  const savedByDate = new Map<string, SessionRow[]>();
  const results: ClassSession[] = [];

  for (const record of records) {
    if (!record.class_id) continue;
    const entries = savedByDate.get(record.date) ?? [];
    entries.push(record);
    savedByDate.set(record.date, entries);
    const schedule = record.schedule_id ? scheduled.get(record.schedule_id) : undefined;
    results.push(toOccurrence(record.date, schedule && belongsToSchedule(schedule, record) ? schedule : undefined, record, coachNames, filterCoachId));
  }
  for (const { date, weekday } of days) {
    const real = savedByDate.get(date) ?? [];
    for (const schedule of schedules) {
      if (schedule.class_id && schedule.day_of_week === weekday && isScheduleEffective(schedule, date)
        && !real.some(record => belongsToSchedule(schedule, record))) {
        results.push(toOccurrence(date, schedule, undefined, coachNames, filterCoachId));
      }
    }
  }

  return results.filter(session => !filterCoachId || session.coaches.some(coach => coach.coachId === filterCoachId))
    .sort((first, second) => first.date.localeCompare(second.date) || first.startTime.localeCompare(second.startTime));
}
