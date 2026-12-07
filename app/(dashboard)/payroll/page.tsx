import { redirect } from 'next/navigation';
import { getCurrentOrganizationContext } from '@/services/organization.service';
import { hasWorkspacePermission } from '@/utils/auth/workspace-permissions';
import PayrollClient from './PayrollClient';

export default async function PayrollPage() {
  const context = await getCurrentOrganizationContext();
  if (!hasWorkspacePermission(context, 'view_payroll')) redirect('/dashboard');
  return <PayrollClient />;
}
