import { redirect } from 'next/navigation';
import { getCurrentOrganizationContext } from '@/services/organization.service';
import { hasWorkspacePermission } from '@/utils/auth/workspace-permissions';
import PayrollPeriodsClient from './PayrollPeriodsClient';

export default async function PayrollPeriodsPage() {
  const context = await getCurrentOrganizationContext();
  const canManage = hasWorkspacePermission(context, 'manage_payroll');
  const canPay = hasWorkspacePermission(context, 'pay_payroll');
  const canView = hasWorkspacePermission(context, 'view_payroll');
  if (!context?.organization || (!canManage && !canPay && !canView)) redirect('/dashboard');
  return <PayrollPeriodsClient key={context.organization.id} organizationId={context.organization.id} cutover={context.organization.payroll_cutover_month}
    canManage={canManage} canPay={canPay} canView={canView} canActivate={context.membership?.role === 'owner'} />;
}
