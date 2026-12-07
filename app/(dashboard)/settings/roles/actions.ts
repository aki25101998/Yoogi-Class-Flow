'use server';

import {
  saveOrganizationRole, 
  deleteOrganizationRole, 
  resetRolePermissionsToDefault 
} from '@/services/roles.service';
import { OrganizationRole } from '@/types/organization';

export async function saveRoleAction(data: {
  id?: string;
  name: string;
  base_role: OrganizationRole;
  description?: string;
  permissions: string[];
}) {
  return await saveOrganizationRole(data);
}

export async function deleteRoleAction(roleId: string) {
  return await deleteOrganizationRole(roleId);
}

export async function resetRoleAction(roleCode: OrganizationRole) {
  return await resetRolePermissionsToDefault(roleCode);
}

