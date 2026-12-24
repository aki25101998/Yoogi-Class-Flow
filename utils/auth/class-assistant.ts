import type { OrganizationContext } from '@/types/organization';

type AssistantContext = OrganizationContext & { organization: NonNullable<OrganizationContext['organization']> };

export function canUseClassAssistant(context: OrganizationContext | null | undefined): context is AssistantContext {
  const membership = context?.membership;
  return Boolean(context?.organization && context.organization.subscription_status !== 'suspended' && membership?.status === 'active'
    && (membership.role === 'owner' || membership.role === 'admin'));
}
