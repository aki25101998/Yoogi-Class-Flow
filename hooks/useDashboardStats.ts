import { useQuery } from '@tanstack/react-query';
import { createClient } from '@/utils/supabase/client';
import { OrganizationContext } from '@/types/organization';

async function fetchDashboardStats(supabase: ReturnType<typeof createClient>, orgId: string) {
    const [coachesRes, classesRes, venuesRes, studentsRes] = await Promise.all([
      supabase.from('organization_members').select('*', { count: 'exact', head: true }).eq('organization_id', orgId).in('status', ['active', 'suspended']),
      supabase.from('venue_classes').select('*', { count: 'exact', head: true }).eq('organization_id', orgId).eq('status', 'active'),
      supabase.from('venues').select('id', { count: 'exact' }).eq('organization_id', orgId).order('name').limit(1),
      supabase.from('students').select('*', { count: 'exact', head: true }).eq('organization_id', orgId)
    ]);

    const error = [coachesRes, classesRes, venuesRes, studentsRes].find(result => result.error)?.error;
    if (error) throw error;
    return {
      coachCount: coachesRes.count || 0,
      classCount: classesRes.count || 0,
      venueCount: venuesRes.count || 0,
      studentCount: studentsRes.count || 0,
      firstVenueId: venuesRes.data?.[0]?.id as string | undefined,
    };
}

export function useDashboardStats(context: OrganizationContext | null) {
  const supabase = createClient();
  const orgId = context?.organization?.id;
  const isAdminOrOwner = context?.membership?.role === 'admin' || context?.membership?.role === 'owner';

  const {
    data: stats = {
      coachCount: 0,
      classCount: 0,
      venueCount: 0,
      studentCount: 0,
      firstVenueId: undefined,
    },
    isLoading,
    error,
  } = useQuery({
    queryKey: ['dashboard-stats', orgId],
    queryFn: async () => {
      if (!orgId) throw new Error('No organization id');
      return fetchDashboardStats(supabase, orgId);
    },
    enabled: !!orgId && isAdminOrOwner,
  });

  return {
    stats,
    isLoading,
    error,
    isAdminOrOwner,
  };
}
