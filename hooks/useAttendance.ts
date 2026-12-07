import { useQuery } from '@tanstack/react-query';
import { createClient } from '@/utils/supabase/client';
import { parseBusinessDate } from '@/utils/date';
import { belongsToSchedule, isScheduleEffective } from '@/utils/session-matching';

export interface AttendanceSessionInfo {
  sessionId?: string; // from class_sessions (null if virtual)
  scheduleId?: string; // from schedules
  classId: string;
  className: string;
  venueName?: string;
  startTime: string;
  endTime: string;
  status: string; // from class_sessions
  canEdit: boolean;
  students: {
    student_id: string;
    name: string;
  }[];
  attendanceRecords: {
    student_id: string;
    status: string;
    note: string;
  }[];
}

export function useAttendance(organizationId: string | undefined, dateStr: string, coachId?: string) {
  const supabase = createClient();

  const {
    data: sessions = [],
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: ['attendanceData', organizationId, dateStr, coachId],
    queryFn: async () => {
      if (!organizationId || !dateStr) return [];

      // 1. Fetch periodic schedules for the day of week
      const dateObj = parseBusinessDate(dateStr);
      const dayOfWeek = dateObj.getDay();

      // If coachId is specified, fetch classes where this coach is assigned in class_coaches
      let assignedClassIds: string[] = [];
      if (coachId) {
        const { data: classCoaches } = await supabase
          .from('class_coaches')
          .select('class_id')
          .eq('organization_id', organizationId)
          .eq('coach_id', coachId);
        assignedClassIds = (classCoaches || []).map((c: any) => c.class_id);
      }

      const { data: schedules, error: scheduleError } = await supabase
        .from('schedules')
        .select(`
          id, class_id, coach_id, start_time, end_time, effective_from, effective_until,
          venue_classes!inner(name, venues(name), class_students(student_id, status, students(name))),
          schedule_coaches(coach_id)
        `)
        .eq('organization_id', organizationId)
        .eq('status', 'active')
        .eq('day_of_week', dayOfWeek);

      if (scheduleError) throw scheduleError;

      // 2. Fetch class_sessions for the date
      const { data: classSessions, error: sessionError } = await supabase
        .from('class_sessions')
        .select(`
          id, schedule_id, class_id, coach_id, start_time, end_time, status, 
          venue_classes!inner(name, venues(name), class_students(student_id, status, students(name))),
          student_session_attendance(student_id, status, note),
          session_coaches(coach_id, removed_at, status)
        `)
        .eq('organization_id', organizationId)
        .eq('date', dateStr);

      if (sessionError) throw sessionError;

      const results: AttendanceSessionInfo[] = [];
      const processedSessionIds = new Set<string>();
      function canEdit(session: NonNullable<typeof classSessions>[number] | undefined) {
        if (!session || !['scheduled', 'checked_in'].includes(session.status)) return false;
        if (!coachId) return true;
        const ownAssignment = session.session_coaches.find(assignment => assignment.coach_id === coachId);
        return ownAssignment ? !ownAssignment.removed_at && ownAssignment.status === 'checked_in'
          : session.coach_id === coachId && session.status === 'checked_in';
      }

      // 3. Merge schedules with class_sessions
      for (const s of (schedules || [])) {
        if (!isScheduleEffective(s, dateStr)) continue;
        const sessionRecord = (classSessions || []).find(r => belongsToSchedule(s, r));
        if (sessionRecord) processedSessionIds.add(sessionRecord.id);
        if (coachId) {
          const isAssigned = sessionRecord
            ? sessionRecord.session_coaches.length
              ? sessionRecord.session_coaches.some(assignment => assignment.coach_id === coachId && !assignment.removed_at)
              : sessionRecord.coach_id === coachId
            : s.schedule_coaches.length
              ? s.schedule_coaches.some(assignment => assignment.coach_id === coachId)
              : s.coach_id ? s.coach_id === coachId : assignedClassIds.includes(s.class_id);
          if (!isAssigned) continue;
        }
        const venueClass = (s.venue_classes as any);
        
        const base: AttendanceSessionInfo = {
          sessionId: sessionRecord?.id,
          scheduleId: s.id,
          classId: s.class_id,
          className: venueClass?.name || '',
          venueName: venueClass?.venues?.name,
          startTime: sessionRecord?.start_time || s.start_time,
          endTime: sessionRecord?.end_time || s.end_time,
          status: sessionRecord?.status || 'pending',
          canEdit: canEdit(sessionRecord),
          students: (venueClass?.class_students || []).filter((cs: any) => cs.status === 'active').map((cs: any) => ({
            student_id: cs.student_id,
            name: cs.students?.name || ''
          })),
          attendanceRecords: sessionRecord?.student_session_attendance || []
        };
        
        results.push(base);
      }

      // 4. Add ad-hoc sessions
      for (const r of (classSessions || [])) {
        if (!processedSessionIds.has(r.id)) {
          if (coachId) {
            const isAssigned = r.session_coaches.length
              ? r.session_coaches.some(assignment => assignment.coach_id === coachId && !assignment.removed_at)
              : r.coach_id === coachId;
            if (!isAssigned) continue;
          }

          const venueClass = (r.venue_classes as any);
          results.push({
            sessionId: r.id,
            scheduleId: r.schedule_id || undefined,
            classId: r.class_id,
            className: venueClass?.name || '',
            venueName: venueClass?.venues?.name,
            startTime: r.start_time || '',
            endTime: r.end_time || '',
            status: r.status,
            canEdit: canEdit(r),
            students: (venueClass?.class_students || []).filter((cs: any) => cs.status === 'active').map((cs: any) => ({
              student_id: cs.student_id,
              name: cs.students?.name || ''
            })),
            attendanceRecords: r.student_session_attendance || []
          });
        }
      }
      
      // Sort by start time
      return results.sort((a, b) => a.startTime.localeCompare(b.startTime));
    },
    enabled: !!organizationId && !!dateStr,
  });

  return {
    sessions,
    isLoading,
    error,
    refetch,
  };
}
