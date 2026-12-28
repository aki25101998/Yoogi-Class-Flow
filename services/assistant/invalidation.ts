import type { AssistantModule } from '@/types/class-assistant';

export const MODULE_REVALIDATE_PATHS: Record<AssistantModule, string[]> = {
  venues: ['/training', '/venues'],
  classes: ['/training', '/classes'],
  schedules: ['/schedule', '/my-schedule', '/my-checkin', '/dashboard', '/attendance', '/training'],
  students: ['/students', '/training', '/classes', '/attendance'],
  coaches: ['/coaches'],
  belts: ['/settings/belts', '/students'],
  attendance: ['/attendance', '/coach-attendance', '/my-checkin', '/my-attendance', '/dashboard', '/payroll'],
  tuition: ['/tuition', '/finance'],
  finance: ['/finance', '/settings/finance-categories'],
  payroll: ['/payroll', '/payroll/periods', '/payroll/salary-rules', '/my-earnings', '/finance'],
  members: ['/settings/members', '/coaches'],
  roles: ['/settings/roles', '/settings/members'],
  settings: ['/settings', '/settings/version-history', '/tuition'],
};

// Keys match hooks/*.ts directly (note: class_students_enrolled stores orgId at index 2).
export const MODULE_QUERY_PREFIXES: Record<AssistantModule, string[]> = {
  venues: ['venues', 'activeVenues', 'training', 'dashboard-stats'],
  classes: ['classes', 'activeClasses', 'class_students_enrolled', 'training', 'venues', 'dashboard-stats'],
  schedules: ['schedules', 'todaySessions', 'mySchedule', 'activeClasses', 'training', 'dashboard-stats'],
  students: ['students', 'student_kpi_stats', 'activeStudents', 'class_students_enrolled', 'training', 'dashboard-stats'],
  coaches: ['coaches', 'activeCoaches', 'coach_quick_profile', 'training', 'dashboard-stats'],
  belts: ['activeBelts', 'students'],
  attendance: ['attendanceData', 'todaySessions', 'myAttendance', 'dashboard-stats', 'salarySessions'],
  tuition: ['tuition', 'student_kpi_stats', 'financeTransactions', 'financial-report', 'dashboard-stats'],
  finance: ['financeTransactions', 'financeCategories', 'financial-report', 'dashboard-stats'],
  payroll: ['salaryConfigs', 'salarySessions', 'salaryProfiles', 'salaryRules', 'financeTransactions', 'financial-report'],
  members: ['coaches', 'activeCoaches'],
  roles: ['coaches', 'activeCoaches'],
  settings: ['venues', 'tuition', 'dashboard-stats'],
};

export function collectQueryPrefixes(modules: AssistantModule[]): Set<string> {
  const prefixes = new Set<string>();
  for (const mod of modules) {
    for (const key of MODULE_QUERY_PREFIXES[mod] ?? []) prefixes.add(key);
  }
  return prefixes;
}

export function collectRevalidatePaths(modules: AssistantModule[]): string[] {
  const paths = new Set<string>();
  for (const mod of modules) {
    for (const path of MODULE_REVALIDATE_PATHS[mod] ?? []) paths.add(path);
  }
  return [...paths];
}
