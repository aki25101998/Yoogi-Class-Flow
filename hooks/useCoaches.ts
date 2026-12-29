import { useQuery } from '@tanstack/react-query';
import { createClient } from '@/utils/supabase/client';
import type { OrganizationRole } from '@/types/organization';

interface CoachDirectoryMember {
  id: string;
  role: OrganizationRole;
  custom_role_title?: string;
  permissions?: string[];
  status: string;
  name: string;
  originalName: string;
  nickname: string;
  email: string;
  coachId?: string;
  photoUrl: string;
  classCount: number;
}

export function useCoaches(organizationId: string | undefined) {
  const supabase = createClient();

  const {
    data: members = [],
    isLoading: isMembersLoading,
    error: membersError,
    refetch,
  } = useQuery<CoachDirectoryMember[]>({
    queryKey: ['coaches', organizationId],
    queryFn: async () => {
      if (!organizationId) return [];
      
      const { data: membersData, error: membersError } = await supabase
        .from('organization_members')
        .select('*, profiles(email, name, avatar_url), coaches(id, status, nickname, photo_url)')
        .eq('organization_id', organizationId)
        .in('status', ['active', 'suspended']);
        
      if (membersError) throw membersError;
      
      const coachIds = (membersData || [])
        .map((m: any) => m.coaches?.[0]?.id)
        .filter(Boolean);

      let classCountsByCoach: Record<string, number> = {};
      if (coachIds.length > 0) {
        const { data: classCoachesData } = await supabase
          .from('class_coaches')
          .select('coach_id')
          .eq('organization_id', organizationId)
          .in('coach_id', coachIds);
          
        if (classCoachesData) {
          classCountsByCoach = classCoachesData.reduce((acc: Record<string, number>, row: any) => {
            acc[row.coach_id] = (acc[row.coach_id] || 0) + 1;
            return acc;
          }, {});
        }
      }
      
      const memberWithClassCount = (membersData || []).map((m: any) => {
        let classCount = 0;
        if (m.coaches && m.coaches.length > 0) {
           classCount = classCountsByCoach[m.coaches[0].id] || 0;
        }
        
        const originalName = m.profiles?.name || m.profiles?.email || '-';
        const nickname = m.coaches?.[0]?.nickname?.trim() || '';
        const photoUrl = m.coaches?.[0]?.photo_url || m.profiles?.avatar_url || '';
        
        // Unified data structure for the UI
        return {
          ...m,
          name: nickname || originalName,
          originalName,
          nickname,
          custom_role_title: m.custom_role_title || '',
          permissions: Array.isArray(m.permissions) ? m.permissions : [],
          email: m.profiles?.email || '-',
          coachId: m.coaches?.[0]?.id,
          photoUrl,
          classCount
        };
      });
      
      return memberWithClassCount;
    },
    enabled: !!organizationId,
  });

  return {
    members,
    isLoading: isMembersLoading,
    error: membersError,
    refetch,
  };
}
