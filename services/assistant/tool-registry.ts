import type { SupabaseClient } from '@supabase/supabase-js';
import type { OrganizationContext, OrganizationRole } from '@/types/organization';
import type {
  AssistantActionPreview,
  AssistantEntityRef,
  AssistantModule,
  AssistantOutcome,
  AssistantRiskCategory,
} from '@/types/class-assistant';
import type { GeminiFunctionDeclaration } from './gemini';

export interface AssistantToolContext {
  organizationContext: OrganizationContext & {
    organization: NonNullable<OrganizationContext['organization']>;
    membership: NonNullable<OrganizationContext['membership']>;
  };
  organizationId: string;
  authUserId: string;
  profileId: string;
  role: OrganizationRole;
  permissions: string[];
  coachId: string | null;
  coachStatus: string | null;
  isAdminOrOwner: boolean;
  isOwner: boolean;
  supabase: SupabaseClient;
}

export interface AssistantToolExecutionMeta {
  requestId: string;
  callIndex: number;
}

export interface AssistantToolExecutionResult {
  ok: boolean;
  data?: unknown;
  error?: string;
  summary?: string;
  label?: string;
  outcome?: AssistantOutcome;
  modules?: AssistantModule[];
  entityRefs?: AssistantEntityRef[];
  mutated?: boolean;
}

export type ToolRiskResolution =
  | { mode: 'auto' }
  | { mode: 'confirm'; category: AssistantRiskCategory };

export interface AssistantTool {
  name: string;
  description: string;
  parameters: GeminiFunctionDeclaration['parameters'];
  modules: AssistantModule[];
  isReadOnly?: boolean;
  authorize: (ctx: AssistantToolContext, args?: Record<string, unknown>) => boolean;
  resolveRisk: (ctx: AssistantToolContext, args: Record<string, unknown>) => ToolRiskResolution;
  preview?: (
    ctx: AssistantToolContext,
    args: Record<string, unknown>,
  ) => Promise<{ ok: true; preview: AssistantActionPreview; normalizedArgs: Record<string, unknown> } | { ok: false; error: string }>;
  execute: (
    ctx: AssistantToolContext,
    args: Record<string, unknown>,
    meta: AssistantToolExecutionMeta,
  ) => Promise<AssistantToolExecutionResult>;
}

// Permanently prohibited from AI execution (defense in depth — never register these tools).
export const BLOCKED_TOOL_NAMES = new Set<string>([
  'reset_organization_data',
  'restore_organization_version',
  'restore_record_to_state',
  'platform_provision_organization',
  'platform_transfer_organization_owner',
  'execute_sql',
]);

export function hasPerm(ctx: AssistantToolContext, permission: string): boolean {
  return ctx.isAdminOrOwner || ctx.permissions.includes(permission);
}

export function isActiveCoach(ctx: AssistantToolContext): boolean {
  return Boolean(ctx.coachId && ctx.coachStatus === 'active');
}

export function createToolRegistry(tools: AssistantTool[]) {
  const byName = new Map<string, AssistantTool>();
  for (const tool of tools) {
    if (BLOCKED_TOOL_NAMES.has(tool.name)) {
      throw new Error(`Tool "${tool.name}" is permanently blocked from AI execution.`);
    }
    if (byName.has(tool.name)) {
      throw new Error(`Duplicate assistant tool registration: "${tool.name}".`);
    }
    byName.set(tool.name, tool);
  }

  return {
    get(name: string): AssistantTool | undefined {
      if (BLOCKED_TOOL_NAMES.has(name)) return undefined;
      return byName.get(name);
    },
    getAll(): AssistantTool[] {
      return [...byName.values()];
    },
    getDeclarationsFor(ctx: AssistantToolContext): GeminiFunctionDeclaration[] {
      return [...byName.values()]
        .filter(tool => tool.authorize(ctx, undefined))
        .map(tool => ({
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        }));
    },
  };
}

export type AssistantToolRegistry = ReturnType<typeof createToolRegistry>;

export function buildToolContext(
  organizationContext: AssistantToolContext['organizationContext'],
  supabase: SupabaseClient,
  authUserId: string,
  profileId: string,
): AssistantToolContext {
  const role = organizationContext.membership.role;
  const permissions = Array.isArray(organizationContext.permissions) ? organizationContext.permissions : [];
  const coach = organizationContext.coach as { id?: string; status?: string } | null | undefined;
  return {
    organizationContext,
    organizationId: organizationContext.organization.id,
    authUserId,
    profileId,
    role,
    permissions,
    coachId: coach?.id ?? null,
    coachStatus: coach?.status ?? null,
    isAdminOrOwner: role === 'owner' || role === 'admin',
    isOwner: role === 'owner',
    supabase,
  };
}
