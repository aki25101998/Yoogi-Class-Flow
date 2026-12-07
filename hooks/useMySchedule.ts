import { useQuery } from '@tanstack/react-query';
import { fetchMyWeeklySessionsAction } from '@/app/(dashboard)/dashboard/actions';

export function useMySchedule(organizationId: string | undefined, coachId: string | undefined, weekStart: string) {
  const { data: schedules = [], isLoading, error } = useQuery({
    queryKey: ['mySchedule', organizationId, coachId, weekStart],
    enabled: !!organizationId && !!coachId,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const sessions = await fetchMyWeeklySessionsAction(weekStart);
      return sessions.map(session => ({
        id: session.sessionId ?? session.scheduleId,
        session_id: session.sessionId,
        schedule_id: session.scheduleId,
        date: session.date,
        class_id: session.classId,
        venue_id: session.venueId,
        venue_classes: { name: session.className },
        venues: { name: session.venueName },
        day_of_week: new Date(`${session.date}T00:00:00Z`).getUTCDay(),
        start_time: session.startTime,
        end_time: session.endTime,
        status: session.status,
        isSubstitute: session.coaches.some(coach => coach.coachId === coachId && coach.isSubstitute),
      }));
    },
  });
  return { schedules, isLoading, error };
}
