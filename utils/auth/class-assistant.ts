import { NextResponse } from 'next/server';
import { getCurrentOrganizationContext } from '@/services/organization.service';
import type { OrganizationContext } from '@/types/organization';

export type AssistantContext = OrganizationContext & {
  organization: NonNullable<OrganizationContext['organization']>;
  membership: NonNullable<OrganizationContext['membership']>;
};

export function canUseClassAssistant(context: OrganizationContext | null | undefined): context is AssistantContext {
  const membership = context?.membership;
  return Boolean(
    context?.organization
    && context.organization.subscription_status !== 'suspended'
    && membership?.status === 'active'
  );
}

export function canImportAssistantExcel(context: OrganizationContext | null | undefined): context is AssistantContext {
  return canUseClassAssistant(context) && (context.membership.role === 'owner' || context.membership.role === 'admin');
}

export interface AssistantAccess {
  context: AssistantContext;
  organizationId: string;
  authUserId: string;
  profileId: string;
}

export async function getAssistantAccess(request: Request, expectedOrgId?: string | null): Promise<AssistantAccess | Response> {
  if (request.headers.get('sec-fetch-site') === 'cross-site') {
    return NextResponse.json({ error: 'Yêu cầu không hợp lệ.' }, { status: 403 });
  }
  const context = await getCurrentOrganizationContext();
  if (!context) {
    return NextResponse.json({ error: 'Hãy đăng nhập để dùng trợ lý.' }, { status: 401 });
  }
  if (!canUseClassAssistant(context)) {
    return NextResponse.json({ error: 'Bạn không có quyền truy cập trợ lý tại trung tâm này.' }, { status: 403 });
  }
  const organizationId = context.organization.id;
  if (expectedOrgId !== undefined && expectedOrgId !== organizationId) {
    return NextResponse.json({ error: 'Trung tâm đã thay đổi. Hãy mở lại trợ lý.' }, { status: 409 });
  }
  return {
    context,
    organizationId,
    authUserId: context.profile.auth_user_id as string,
    profileId: context.profile.id as string,
  };
}
