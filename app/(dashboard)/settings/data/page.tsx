import { redirect } from 'next/navigation';
import { getCurrentOrganizationContext } from '@/services/organization.service';
import { getSettingsLinks } from '@/utils/auth/settings-navigation';
import DataManagementClient from './DataManagementClient';

export default async function DataManagementPage() {
  const context = await getCurrentOrganizationContext();
  if (!getSettingsLinks(context).some(link => link.route === '/settings/data')) redirect('/dashboard');
  return <DataManagementClient />;
}
