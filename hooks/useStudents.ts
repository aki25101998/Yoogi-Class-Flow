import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { createClient } from '@/utils/supabase/client';

export interface StudentStats {
  total: number;
  active: number;
  suspended: number;
  inactive: number;
  unpaidTuition: number;
  attendanceRate: number;
}

interface StudentFilters {
  status: string;
  search: string;
  venueId: string;
  classId: string;
  beltId: string;
}

interface StudentRow {
  id: string;
  name: string;
  class_students: { id: string; class_id: string; status: string }[];
}

const studentColumns = `*, organization_belts(id, name, display_order), venues(id, name),
  class_students(id, class_id, status, venue_classes(id, name, venue_id, venues(id, name)))`;
const zeroStats = { total: 0, active: 0, suspended: 0, inactive: 0, unpaidTuition: 0, attendanceRate: 100 };

async function getStudentPage(organizationId: string, offset: number, pageSize: number, filters?: StudentFilters) {
  const supabase = createClient();
  let query = supabase.from('students')
    .select(filters?.classId ? `${studentColumns}, matching_class:class_students!inner(id)` : studentColumns, { count: 'exact' })
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false });

  if (filters?.status && filters.status !== 'all') query = query.eq('status', filters.status);
  if (filters?.venueId) query = query.eq('venue_id', filters.venueId);
  if (filters?.beltId) query = query.eq('current_belt_id', filters.beltId);
  if (filters?.classId) query = query.eq('matching_class.class_id', filters.classId).eq('matching_class.status', 'active');
  if (filters?.search) {
    const literal = filters.search.replace(/[\\%_]/g, '\\$&');
    const pattern = `"%${literal.replace(/["\\]/g, '\\$&')}%"`;
    query = query.or(['name', 'phone', 'parent_name', 'parent_phone'].map(column => `${column}.ilike.${pattern}`).join(','));
  }

  const { data, count, error } = await query.range(offset, offset + pageSize - 1).overrideTypes<StudentRow[], { merge: false }>();
  if (error) throw error;
  const students = (data ?? []).map(student => ({
    ...student,
    class_students: student.class_students?.filter((entry: { status: string }) => entry.status === 'active') || [],
  }));
  return { students, count };
}

export async function fetchAllStudents(organizationId: string) {
  const students: Awaited<ReturnType<typeof getStudentPage>>['students'] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const page = await getStudentPage(organizationId, offset, pageSize);
    students.push(...page.students);
    if (page.students.length < pageSize) return students;
  }
}

export function useStudents(organizationId: string | undefined, filters: StudentFilters) {
  const supabase = createClient();
  const pageSize = 40;
  const list = useInfiniteQuery({
    queryKey: ['students', organizationId, filters],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => organizationId ? getStudentPage(organizationId, pageParam, pageSize, filters) : { students: [], count: 0 },
    getNextPageParam: (lastPage, _allPages, offset) => (
      lastPage.students.length === pageSize && (lastPage.count === null || offset + pageSize < lastPage.count) ? offset + pageSize : undefined
    ),
    enabled: !!organizationId,
  });

  // KPI Stats Query
  const {
    data: stats = zeroStats,
    isLoading: isStatsLoading,
  } = useQuery<StudentStats>({
    queryKey: ['student_kpi_stats', organizationId],
    queryFn: async () => {
      if (!organizationId) return zeroStats;

      const [total, active, suspended, inactive] = await Promise.all(['all', 'active', 'suspended', 'inactive'].map(async status => {
        let countQuery = supabase.from('students').select('id', { count: 'exact', head: true }).eq('organization_id', organizationId);
        if (status !== 'all') countQuery = countQuery.eq('status', status);
        const { count, error } = await countQuery;
        if (error) throw error;
        return count ?? 0;
      }));

      // 2. Unpaid or Partial Tuition count (unique students with pending tuition)
      const { data: tData, error: tErr } = await supabase
        .from('tuition')
        .select('student_id, status')
        .eq('organization_id', organizationId)
        .in('status', ['unpaid', 'partial']);

      if (tErr) console.error('Error fetching unpaid tuition:', tErr);
      const unpaidStudentIds = new Set(tData?.map(t => t.student_id));
      const unpaidTuition = unpaidStudentIds.size;

      // 3. Attendance Rate (Optimized: 0-byte payload count directly on database)
      const [totalAttRes, presentAttRes] = await Promise.all([
        supabase
          .from('student_session_attendance')
          .select('*', { count: 'exact', head: true })
          .eq('organization_id', organizationId),
        supabase
          .from('student_session_attendance')
          .select('*', { count: 'exact', head: true })
          .eq('organization_id', organizationId)
          .eq('status', 'present')
      ]);

      const totalAtt = totalAttRes.count || 0;
      const presentAtt = presentAttRes.count || 0;
      const attendanceRate = totalAtt > 0 ? Math.round((presentAtt / totalAtt) * 100) : 100;

      return {
        total,
        active,
        suspended,
        inactive,
        unpaidTuition,
        attendanceRate,
      };
    },
    enabled: !!organizationId,
  });

  const {
    data: availableClasses = [],
    isLoading: isClassesLoading,
  } = useQuery({
    queryKey: ['activeClasses', organizationId, 'students'],
    queryFn: async () => {
      if (!organizationId) return [];
      const { data, error } = await supabase
        .from('venue_classes')
        .select('id, name, venue_id, start_time, end_time, venues(id, name)')
        .eq('organization_id', organizationId)
        .eq('status', 'active');
      
      if (error) throw error;
      return data || [];
    },
    enabled: !!organizationId,
  });

  const {
    data: availableBelts = [],
    isLoading: isBeltsLoading,
  } = useQuery({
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

  const {
    data: availableVenues = [],
    isLoading: isVenuesLoading,
  } = useQuery({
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
    students: list.data?.pages.flatMap(page => page.students) ?? [],
    filteredCount: list.data?.pages[0]?.count ?? 0,
    stats,
    availableClasses,
    availableBelts,
    availableVenues,
    isLoading: list.isLoading,
    isStatsLoading,
    error: list.error,
    refetch: list.refetch,
    fetchNextPage: list.fetchNextPage,
    hasNextPage: list.hasNextPage,
    isFetchingNextPage: list.isFetchingNextPage,
  };
}
