import { redirect } from 'next/navigation';
import { getCurrentOrganizationContext } from '@/services/organization.service';
import { canManageCoachAttendance } from '@/utils/auth/workspace-home';
import CoachAttendanceClient from './CoachAttendanceClient';

export default async function CoachAttendancePage() {
  const context = await getCurrentOrganizationContext();
  if (!canManageCoachAttendance(context)) redirect('/dashboard');
  return <CoachAttendanceClient />;
}
