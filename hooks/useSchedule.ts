import { useQuery } from '@tanstack/react-query';
import { createClient } from '@/utils/supabase/client';

export function useSchedule(organizationId: string | undefined) {
  const supabase = createClient();

  const {
    data: schedules = [],
    isLoading: isSchedulesLoading,
    error: schedulesError, refetch: retrySchedules, isFetching: fetchingSchedules,
  } = useQuery({
    queryKey: ['schedules', organizationId],
    queryFn: async () => {
      if (!organizationId) return [];
      const { data, error } = await supabase
        .from('schedules')
        .select('*, venue_classes(name), coaches(id, organization_members(profiles(name))), venues(name)')
        .eq('organization_id', organizationId)
        .eq('status', 'active')
        .order('start_time', { ascending: true });
      
      if (error) throw error;
      return (data || []).map((s: any) => {
        let coachName = '';
        if (s.coaches) {
          const members = s.coaches.organization_members;
          if (Array.isArray(members)) {
            coachName = members[0]?.profiles?.name || '';
          } else {
            coachName = members?.profiles?.name || '';
          }
        }
        return {
          ...s,
          coachName: coachName || 'Chưa gán HLV',
        };
      });
    },
    enabled: !!organizationId,
  });

  const { data: classes = [], isLoading: isClassesLoading, error: classesError, refetch: retryClasses, isFetching: fetchingClasses } = useQuery({
    queryKey: ['activeClasses', organizationId, 'schedule'],
    queryFn: async () => {
      if (!organizationId) return [];
      const { data, error } = await supabase
        .from('venue_classes')
        .select('id, name, start_time, end_time, venues(name)')
        .eq('organization_id', organizationId)
        .eq('status', 'active');
      if (error) throw error;
      return data || [];
    },
    enabled: !!organizationId,
  });

  const { data: coaches = [], isLoading: isCoachesLoading, error: coachesError, refetch: retryCoaches, isFetching: fetchingCoaches } = useQuery({
    queryKey: ['activeCoaches', organizationId, 'schedule'],
    queryFn: async () => {
      if (!organizationId) return [];
      const { data, error } = await supabase
        .from('coaches')
        .select('id, organization_members(role, profiles(name))')
        .eq('organization_id', organizationId)
        .eq('status', 'active');
      if (error) throw error;
      return (data || []).map((coach: any) => ({
        id: coach.id,
        name: coach.organization_members?.profiles?.name || 'Chưa có tên'
      }));
    },
    enabled: !!organizationId,
  });

  const { data: venues = [], isLoading: isVenuesLoading, error: venuesError, refetch: retryVenues, isFetching: fetchingVenues } = useQuery({
    queryKey: ['activeVenues', organizationId],
    queryFn: async () => {
      if (!organizationId) return [];
      const { data, error } = await supabase
        .from('venues')
        .select('id, name')
        .eq('organization_id', organizationId)
        .eq('status', 'active')
        .order('name');
      if (error) throw error;
      return data || [];
    },
    enabled: !!organizationId,
  });

  return {
    schedules,
    classes,
    coaches,
    venues,
    isLoading: isSchedulesLoading || isClassesLoading || isCoachesLoading || isVenuesLoading,
    error: schedulesError || classesError || coachesError || venuesError,
    retrying: fetchingSchedules || fetchingClasses || fetchingCoaches || fetchingVenues,
    retry: () => Promise.all([
      schedulesError && retrySchedules(),
      classesError && retryClasses(),
      coachesError && retryCoaches(),
      venuesError && retryVenues(),
    ]),
  };
}
