import { redirect } from 'next/navigation';
import { getCurrentOrganizationContext } from '@/services/organization.service';
import { hasWorkspacePermission } from '@/utils/auth/workspace-permissions';
import CoachAttendanceClient from './CoachAttendanceClient';

export default async function CoachAttendancePage() {
  const context = await getCurrentOrganizationContext();
  if (!hasWorkspacePermission(context, 'manage_attendance') && !hasWorkspacePermission(context, 'manage_schedule')) redirect('/dashboard');
  return <CoachAttendanceClient />;
}
