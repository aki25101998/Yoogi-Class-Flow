import { useQuery } from '@tanstack/react-query';
import { createClient } from '@/utils/supabase/client';

export function useTrainingManagement(organizationId: string | undefined) {
  const supabase = createClient();

  // 1. Level 1: Venues List (with stats)
  const {
    data: venues = [],
    isLoading: isVenuesLoading,
    error: venuesError,
    refetch: retryVenues,
    isFetching: isVenuesFetching,
  } = useQuery({
    queryKey: ['training', organizationId, 'venues'],
    queryFn: async () => {
      if (!organizationId) return [];
      
      let venuesList: any[] = [];
      const { data, error } = await supabase
        .from('venues')
        .select(`
          id, 
          name, 
          address,
          status,
          image_url,
          image_position,
          venue_classes(id, status, class_students(id, status))
        `)
        .eq('organization_id', organizationId)
        .order('name');
        
      if (error && (error.message.includes('image_position') || error.message.includes('image_url'))) {
        const retry = await supabase
          .from('venues')
          .select(`
            id, 
            name, 
            address,
            status,
            venue_classes(id, status, class_students(id, status))
          `)
          .eq('organization_id', organizationId)
          .order('name');
        if (retry.error) throw retry.error;
        venuesList = retry.data || [];
      } else if (error) {
        throw error;
      } else {
        venuesList = data || [];
      }
      
      // Calculate summary stats per venue
      return venuesList.map((venue: any) => {
        const activeClasses = venue.venue_classes?.filter((c: any) => c.status === 'active') || [];
        const studentsCount = activeClasses.reduce((acc: number, c: any) => {
          return acc + (c.class_students?.filter((s: any) => s.status === 'active').length || 0);
        }, 0);
        
        return {
          id: venue.id,
          name: venue.name,
          address: venue.address,
          status: venue.status,
          image_url: venue.image_url || '',
          image_position: venue.image_position || '50% 50%',
          activeClassesCount: activeClasses.length,
          totalStudentsCount: studentsCount
        };
      });
    },
    enabled: !!organizationId,
  });

  return {
    venues,
    isVenuesLoading,
    venuesError,
    retryVenues,
    isVenuesFetching,
  };
}

export function useTrainingVenueDetails(organizationId: string | undefined, venueId: string | undefined) {
  const supabase = createClient();

  // Level 2: Venue details + Classes
  const {
    data: venue = null,
    isLoading: isVenueLoading,
    error: venueError,
  } = useQuery({
    queryKey: ['training', organizationId, 'venueDetails', venueId],
    queryFn: async () => {
      if (!organizationId || !venueId) return null;
      
      const { data: venueData, error: venueError } = await supabase
        .from('venues')
        .select('*')
        .eq('id', venueId)
        .eq('organization_id', organizationId)
        .maybeSingle();
        
      if (venueError) throw venueError;
      if (!venueData) return null; // Venue doesn't exist or no permission
      
      let classesWithStats: any[] = [];
      let activeClassIds: string[] = [];
      let classesErrorState = null;
      let studentsErrorState = null;
      
      const { data: classesData, error: classesError } = await supabase
        .from('venue_classes')
        .select(`
          *,
          schedules(id, day_of_week, start_time, end_time, status, effective_from, effective_until),
          class_students(id, student_id, status),
          class_coaches(role, coach_id, coaches(id, organization_members(profiles(name))))
        `)
        .eq('venue_id', venueId)
        .eq('organization_id', organizationId)
        .order('name');
        
      if (classesError) {
        classesErrorState = classesError;
      } else if (classesData) {
        classesWithStats = classesData.map((c: any) => {
          const mappedCoaches = (c.class_coaches || []).map((cc: any) => ({
            coach_id: cc.coach_id,
            name: cc.coaches?.organization_members?.profiles?.name || 'Unknown',
            role: (cc.role || '').toUpperCase()
          })).sort((a: any, b: any) => a.role === 'HEAD_COACH' ? -1 : 1);
          
          return {
            ...c,
            coaches: mappedCoaches,
            studentsCount: c.class_students?.filter((s: any) => s.status === 'active').length || 0
          };
        });
        activeClassIds = classesData.filter((c: any) => c.status === 'active').map((c: any) => c.id);
      }
      
      let venueStudents: any[] = [];

      const { data: directStudentsData, error: studentsError } = await supabase
        .from('students')
        .select(`
          id, name, nickname, dob, phone, parent_name, parent_phone, status,
          organization_belts(id, name),
          class_students(status, class_id, venue_classes(id, name, venue_id, status))
        `)
        .eq('organization_id', organizationId)
        .eq('venue_id', venueId)
        .order('name');

      if (studentsError && studentsError.message.includes('nickname')) {
        const retry = await supabase
          .from('students')
          .select(`
            id, name, dob, phone, parent_name, parent_phone, status,
            organization_belts(id, name),
            class_students(status, class_id, venue_classes(id, name, venue_id, status))
          `)
          .eq('organization_id', organizationId)
          .eq('venue_id', venueId)
          .order('name');
        if (retry.error) {
          studentsErrorState = retry.error;
        } else {
          venueStudents = (retry.data || []).map((st: any) => {
            const activeEnrollment = (st.class_students || []).find(
              (cs: any) => cs.status === 'active' && cs.venue_classes?.venue_id === venueId,
            );
            return {
              ...st,
              nickname: '',
              class_name: activeEnrollment?.venue_classes?.name,
              class_id: activeEnrollment?.class_id,
            };
          });
        }
      } else if (studentsError) {
        studentsErrorState = studentsError;
      } else if (directStudentsData) {
        venueStudents = directStudentsData.map((st: any) => {
          const activeEnrollment = (st.class_students || []).find(
            (cs: any) => cs.status === 'active' && cs.venue_classes?.venue_id === venueId,
          );
          return {
            ...st,
            class_name: activeEnrollment?.venue_classes?.name,
            class_id: activeEnrollment?.class_id,
          };
        });
      }

      return {
        ...venueData,
        classes: classesWithStats,
        students: venueStudents,
        classesError: classesErrorState,
        studentsError: studentsErrorState
      };
    },
    enabled: !!organizationId && !!venueId,
  });

  return {
    venue,
    isVenueLoading,
    venueError,
  };
}

export function useTrainingClassDetails(organizationId: string | undefined, venueId: string | undefined, classId: string | undefined) {
  const supabase = createClient();

  // Level 3: Class details + Students
  const {
    data: classDetails = null,
    isLoading: isClassLoading,
    error: classError,
  } = useQuery({
    queryKey: ['training', organizationId, 'classDetails', classId],
    queryFn: async () => {
      if (!organizationId || !venueId || !classId) return null;
      
      // Get class details
      const { data: classData, error: classInfoError } = await supabase
        .from('venue_classes')
        .select(`
          *,
          venues(name),
          class_coaches(role, coach_id, coaches(id, organization_members(profiles(name))))
        `)
        .eq('id', classId)
        .eq('venue_id', venueId)
        .eq('organization_id', organizationId)
        .single();
        
      if (classInfoError) throw classInfoError;
      
      const mappedCoaches = (classData.class_coaches || []).map((cc: any) => ({
        coach_id: cc.coach_id,
        name: cc.coaches?.organization_members?.profiles?.name || 'Unknown',
        role: (cc.role || '').toUpperCase()
      })).sort((a: any, b: any) => a.role === 'HEAD_COACH' ? -1 : 1);
      
      const normalizedClassData = {
        ...classData,
        coaches: mappedCoaches,
      };
      
      // Get students mapped to this class
      const { data: classStudents, error: classStudentsError } = await supabase
        .from('class_students')
        .select(`
          id, status,
          students(id, name, phone, dob, parent_name, parent_phone, status, organization_belts(id, name))
        `)
        .eq('class_id', classId);
        
      if (classStudentsError) throw classStudentsError;
      
      const studentsList = classStudents.map((cs: any) => ({
        ...cs.students,
        class_student_id: cs.id,
        class_student_status: cs.status,
      }));
      
      return {
        ...normalizedClassData,
        students: studentsList
      };
    },
    enabled: !!organizationId && !!venueId && !!classId,
  });

  return {
    classDetails,
    isClassLoading,
    classError,
  };
}

// Helper to fetch global lookup data required for forms (Belts, active venues, etc.)
export function useTrainingFormLookups(organizationId: string | undefined, venueId?: string) {
  const supabase = createClient();

  const { data: activeBelts = [] } = useQuery({
    queryKey: ['activeBelts', organizationId],
    queryFn: async () => {
      if (!organizationId) return [];
      const { data, error } = await supabase
        .from('organization_belts')
        .select('*')
        .eq('organization_id', organizationId)
        .eq('is_active', true)
        .order('display_order', { ascending: true });
      if (error) throw error;
      return data || [];
    },
    enabled: !!organizationId,
  });

  const { data: activeClassesForVenue = [] } = useQuery({
    queryKey: ['activeClasses', organizationId, venueId],
    queryFn: async () => {
      if (!organizationId || !venueId) return [];
      const { data, error } = await supabase
        .from('venue_classes')
        .select('id, name')
        .eq('organization_id', organizationId)
        .eq('venue_id', venueId)
        .eq('status', 'active');
      if (error) throw error;
      return data || [];
    },
    enabled: !!organizationId && !!venueId,
  });
  
  const { data: activeCoaches = [] } = useQuery({
    queryKey: ['activeCoaches', organizationId, 'training'],
    queryFn: async () => {
      if (!organizationId) return [];
      const { data, error } = await supabase
        .from('coaches')
        .select('id, organization_members(profiles(name))')
        .eq('organization_id', organizationId)
        .eq('status', 'active');
      if (error) throw error;
      
      const mapped = (data || []).map((c: any) => ({
        id: c.id,
        name: c.organization_members?.profiles?.name || 'Unknown'
      }));
      return mapped.sort((a, b) => a.name.localeCompare(b.name));
    },
    enabled: !!organizationId,
  });

  return {
    activeBelts,
    activeClassesForVenue,
    activeCoaches,
  };
}
