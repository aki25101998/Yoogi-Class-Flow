import { useQuery } from '@tanstack/react-query';
import { createClient } from '@/utils/supabase/client';

export function useMyAttendance(organizationId: string | undefined, coachId: string | undefined) {
  const supabase = createClient();

  const { data: sessions = [], isLoading } = useQuery({
    queryKey: ['myAttendance', organizationId, coachId],
    queryFn: async () => {
      if (!organizationId || !coachId) return [];

      // 1. Get session_ids where coach is in session_coaches
      const { data: sessionCoaches, error: assignmentError } = await supabase
        .from('session_coaches')
        .select('session_id, status, check_in_at, check_out_at, approval_status, removed_at')
        .eq('organization_id', organizationId)
        .eq('coach_id', coachId);
      if (assignmentError) throw assignmentError;

      const sessionIds = (sessionCoaches || []).map((sc: any) => sc.session_id);

      // 2. Fetch class_sessions matching coach_id OR in sessionIds
      let query = supabase
        .from('class_sessions')
        .select('id, date, coach_id, start_time, end_time, status, venue_classes(name, venue_id, venues(id, name))')
        .eq('organization_id', organizationId)
        .order('date', { ascending: false })
        .order('start_time', { ascending: false })
        .limit(30);

      if (sessionIds.length > 0) {
        query = query.or(`coach_id.eq.${coachId},id.in.(${sessionIds.join(',')})`);
      } else {
        query = query.eq('coach_id', coachId);
      }

      const { data, error } = await query;
      if (error) throw error;
      const ownAssignments = new Map((sessionCoaches ?? []).map(assignment => [assignment.session_id, assignment]));
      return (data ?? []).map(session => {
        const own = ownAssignments.get(session.id);
        const terminal = session.status === 'cancelled' || (session.coach_id === coachId && ['approved', 'paid', 'rejected'].includes(session.status));
        return { ...session, status: terminal ? session.status : own?.removed_at ? 'replaced' : own?.status ?? session.status,
          check_in_at: own?.check_in_at, check_out_at: own?.check_out_at, approval_status: own?.approval_status };
      });
    },
    enabled: !!organizationId && !!coachId,
  });

  return { sessions, isLoading };
}
