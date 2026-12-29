import { calculatePayrollPeriodAction } from '@/app/(dashboard)/payroll/periods/actions';
import {
  approveSalarySessionAction,
  payCoachSalaryAction,
  rejectSalarySessionAction,
} from '@/app/(dashboard)/payroll/actions';
import {
  activateSalaryRuleAction,
  assignRuleToCoachAction,
  createSalaryRuleAction,
  deactivateSalaryRuleAction,
  unassignRuleFromCoachAction,
  updateSalaryRuleAction,
} from '@/app/(dashboard)/payroll/salary-rules/actions';
import type { CreateSalaryRuleInput } from '@/types/salary';
import { formatTitleCase, formatVnd, isValidMonth, isValidUuid, safeErrorMessage } from '../helpers';
import { hasPerm, type AssistantTool } from '../tool-registry';

export const payrollTools: AssistantTool[] = [
  {
    name: 'activate_coach_payroll',
    description: 'Bật chế độ Kỳ lương HLV mới từ một tháng cụ thể (CHỈ Chủ trung tâm; yêu cầu xác nhận).',
    parameters: {
      type: 'object',
      properties: { month: { type: 'string', description: 'Tháng bắt đầu YYYY-MM.' } },
      required: ['month'],
    },
    modules: ['payroll', 'settings'],
    authorize: ctx => ctx.isOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'payroll' }),
    async preview(_ctx, args) {
      if (!isValidMonth(args.month)) return { ok: false, error: 'Tháng áp dụng phải có dạng YYYY-MM.' };
      return {
        ok: true,
        normalizedArgs: { month: args.month.trim() },
        preview: {
          title: `Bật Kỳ lương HLV từ tháng ${args.month}`,
          summary: `Chuyển đổi trung tâm sang luồng kỳ lương HLV từ ${args.month}.`,
          fields: [{ label: 'Tháng chuyển đổi', value: args.month }],
          warning: 'Thao tác không thể đổi lại sau khi đã bật.',
          confirmLabel: 'Xác nhận bật kỳ lương',
        },
      };
    },
    async execute(ctx, args) {
      const { error } = await ctx.supabase.rpc('activate_coach_payroll', { p_org_id: ctx.organizationId, p_month: String(args.month) });
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không bật được kỳ lương HLV.') };
      return { ok: true, mutated: true, outcome: 'updated', label: 'Kỳ lương HLV', summary: `Đã bật kỳ lương HLV từ tháng ${args.month}.`, modules: ['payroll', 'settings'] };
    },
  },
  {
    name: 'create_period_adjustment',
    description: 'Thêm thưởng, phụ cấp, khấu trừ hoặc điều chỉnh vào một kỳ lương đang mở (yêu cầu xác nhận).',
    parameters: {
      type: 'object',
      properties: {
        month: { type: 'string' },
        coach_id: { type: 'string' },
        kind: { type: 'string', enum: ['BONUS', 'ALLOWANCE', 'DEDUCTION', 'CORRECTION'] },
        amount: { type: 'number' },
        reason: { type: 'string' },
        source_month: { type: 'string' },
      },
      required: ['month', 'coach_id', 'kind', 'amount', 'reason'],
    },
    modules: ['payroll'],
    authorize: ctx => hasPerm(ctx, 'manage_payroll'),
    resolveRisk: () => ({ mode: 'confirm', category: 'payroll' }),
    async preview(ctx, args) {
      const amount = Math.round(Number(args.amount));
      const reason = typeof args.reason === 'string' ? args.reason.trim().slice(0, 500) : '';
      if (!isValidMonth(args.month) || !isValidUuid(args.coach_id) || !Number.isFinite(amount) || amount <= 0 || !reason) {
        return { ok: false, error: 'Thiếu tháng, HLV, số tiền > 0 hoặc lý do hợp lệ.' };
      }
      const { data: coach } = await ctx.supabase.from('coaches').select('id, nickname, organization_members(profiles(name))').eq('id', args.coach_id).eq('organization_id', ctx.organizationId).maybeSingle();
      if (!coach) return { ok: false, error: 'Không tìm thấy HLV.' };
      const member = coach.organization_members as unknown as { profiles?: { name?: string } } | null;
      const coachName = coach.nickname || member?.profiles?.name || 'HLV';
      return {
        ok: true,
        normalizedArgs: {
          month: args.month, coach_id: coach.id, kind: String(args.kind), amount, reason,
          source_month: isValidMonth(args.source_month) ? args.source_month : null,
        },
        preview: {
          title: `Điều chỉnh lương ${args.month} — ${coachName}`,
          summary: `${String(args.kind)} ${formatVnd(amount)}: ${reason}.`,
          fields: [
            { label: 'HLV', value: coachName },
            { label: 'Loại', value: String(args.kind) },
            { label: 'Số tiền', value: formatVnd(amount) },
            { label: 'Lý do', value: reason },
          ],
          confirmLabel: 'Lưu điều chỉnh',
        },
      };
    },
    async execute(ctx, args, meta) {
      const { error } = await ctx.supabase.rpc('create_period_salary_adjustment', {
        p_org_id: ctx.organizationId,
        p_month: String(args.month),
        p_coach_id: String(args.coach_id),
        p_kind: String(args.kind),
        p_amount: Number(args.amount),
        p_reason: String(args.reason),
        p_source_month: (args.source_month as string | null) ?? null,
        p_request_id: meta.requestId,
      });
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không lưu được điều chỉnh lương.') };
      return { ok: true, mutated: true, outcome: 'created', label: 'Điều chỉnh lương', summary: `Đã thêm điều chỉnh ${formatVnd(Number(args.amount))} vào kỳ ${args.month}.`, modules: ['payroll'] };
    },
  },
  {
    name: 'calculate_payroll_period',
    description: 'Lập bản nháp tính lương cho một tháng (yêu cầu xác nhận).',
    parameters: {
      type: 'object',
      properties: { month: { type: 'string' } },
      required: ['month'],
    },
    modules: ['payroll'],
    authorize: ctx => hasPerm(ctx, 'manage_payroll'),
    resolveRisk: () => ({ mode: 'confirm', category: 'payroll' }),
    async preview(_ctx, args) {
      if (!isValidMonth(args.month)) return { ok: false, error: 'Tháng phải có dạng YYYY-MM.' };
      return {
        ok: true,
        normalizedArgs: { month: args.month },
        preview: {
          title: `Tính bản nháp lương tháng ${args.month}`,
          summary: `Chạy Salary Engine tính lại toàn bộ dòng lương cho kỳ ${args.month}.`,
          fields: [{ label: 'Kỳ lương', value: args.month }],
          confirmLabel: 'Tính bản nháp',
        },
      };
    },
    async execute(ctx, args) {
      if (ctx.organizationContext.organization.subscription_status === 'suspended') {
        return { ok: false, error: 'Trung tâm đang bị tạm khóa.' };
      }
      const res = await calculatePayrollPeriodAction(String(args.month));
      if (!res.success) return { ok: false, error: res.error || 'Không tính được bản nháp lương.' };
      return { ok: true, mutated: true, outcome: 'updated', label: `Bản nháp lương ${args.month}`, summary: `Đã lập xong bản nháp lương tháng ${args.month}.`, modules: ['payroll'] };
    },
  },
  {
    name: 'close_payroll_period',
    description: 'Chốt kỳ lương HLV (khóa công & dòng lương của tháng; yêu cầu xác nhận).',
    parameters: {
      type: 'object',
      properties: { month: { type: 'string' } },
      required: ['month'],
    },
    modules: ['payroll'],
    authorize: ctx => hasPerm(ctx, 'manage_payroll'),
    resolveRisk: () => ({ mode: 'confirm', category: 'payroll' }),
    async preview(_ctx, args) {
      if (!isValidMonth(args.month)) return { ok: false, error: 'Tháng phải có dạng YYYY-MM.' };
      return {
        ok: true,
        normalizedArgs: { month: args.month },
        preview: {
          title: `Chốt kỳ lương tháng ${args.month}`,
          summary: `Khóa toàn bộ ca dạy, công và bản nháp lương tháng ${args.month}.`,
          fields: [{ label: 'Kỳ lương', value: args.month }],
          warning: 'Sau khi chốt sẽ không thể sửa công trong tháng này.',
          confirmLabel: 'Xác nhận chốt kỳ',
        },
      };
    },
    async execute(ctx, args) {
      const { error } = await ctx.supabase.rpc('close_coach_payroll_period', { p_org_id: ctx.organizationId, p_month: String(args.month) });
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không chốt được kỳ lương.') };
      return { ok: true, mutated: true, outcome: 'updated', label: `Chốt lương ${args.month}`, summary: `Đã chốt kỳ lương tháng ${args.month}.`, modules: ['payroll'] };
    },
  },
  {
    name: 'disburse_payroll_period',
    description: 'Ghi nhận chi lương HLV cho kỳ đã chốt (tạo bút toán sổ quỹ `category = payroll`; yêu cầu xác nhận).',
    parameters: {
      type: 'object',
      properties: {
        month: { type: 'string' },
        coach_id: { type: 'string' },
        reference: { type: 'string', description: 'Mã chứng từ chuyển khoản / phiếu chi.' },
      },
      required: ['month', 'coach_id', 'reference'],
    },
    modules: ['payroll', 'finance'],
    authorize: ctx => hasPerm(ctx, 'pay_payroll'),
    resolveRisk: () => ({ mode: 'confirm', category: 'payroll' }),
    async preview(ctx, args) {
      const ref = typeof args.reference === 'string' ? args.reference.trim().slice(0, 150) : '';
      if (!isValidMonth(args.month) || !isValidUuid(args.coach_id) || !ref) {
        return { ok: false, error: 'Thiếu tháng, HLV hoặc mã chứng từ.' };
      }
      const { data: period } = await ctx.supabase.from('payroll_periods').select('id, status').eq('organization_id', ctx.organizationId).eq('month', args.month).maybeSingle();
      if (!period) return { ok: false, error: 'Không tìm thấy kỳ lương.' };
      const { data: existing } = await ctx.supabase.from('coach_payroll_disbursements').select('amount').eq('organization_id', ctx.organizationId).eq('period_id', period.id).eq('coach_id', args.coach_id).maybeSingle();
      if (existing) return { ok: false, error: `Phiếu lương HLV kỳ ${args.month} đã được ghi nhận chi trước đó (${formatVnd(Number(existing.amount))}).` };
      const { data: coach } = await ctx.supabase.from('coaches').select('id, nickname, organization_members(profiles(name))').eq('id', args.coach_id).eq('organization_id', ctx.organizationId).maybeSingle();
      const member = coach?.organization_members as unknown as { profiles?: { name?: string } } | null;
      const coachName = coach?.nickname || member?.profiles?.name || 'HLV';
      return {
        ok: true,
        normalizedArgs: { month: args.month, coach_id: args.coach_id, reference: ref },
        preview: {
          title: `Ghi nhận chi lương ${args.month} — ${coachName}`,
          summary: `Ghi nhận chi lương cho ${coachName} (mã chứng từ: ${ref}).`,
          fields: [
            { label: 'Kỳ lương', value: args.month },
            { label: 'HLV', value: coachName },
            { label: 'Mã chứng từ', value: ref },
          ],
          warning: 'Sẽ tự động ghi bút toán chi (category=payroll) vào Sổ quỹ nếu số tiền > 0.',
          confirmLabel: 'Xác nhận chi lương',
        },
      };
    },
    async execute(ctx, args) {
      const { data, error } = await ctx.supabase.rpc('disburse_coach_payroll', {
        p_org_id: ctx.organizationId,
        p_month: String(args.month),
        p_coach_id: String(args.coach_id),
        p_reference: String(args.reference),
      });
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không ghi nhận được chi lương.') };
      return {
        ok: true,
        mutated: true,
        outcome: 'updated',
        label: `Chi lương ${args.month}`,
        summary: `Đã ghi nhận chi lương ${formatVnd(Number(data?.amount ?? 0))} (chứng từ: ${args.reference}).`,
        modules: ['payroll', 'finance'],
      };
    },
  },
  {
    name: 'create_salary_rule',
    description: 'Tạo quy tắc tính lương mới (yêu cầu xác nhận; Owner/Admin).',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        calculation_type: { type: 'string', enum: ['FIXED_MONTHLY', 'FIXED_PER_SESSION', 'PER_STUDENT', 'PERCENT_REVENUE', 'BONUS', 'ALLOWANCE', 'DEDUCTION'] },
        scope_type: { type: 'string', enum: ['ORGANIZATION', 'VENUE', 'CLASS', 'COACH', 'COACH_ROLE', 'CLASS_TYPE'] },
        merge_mode: { type: 'string', enum: ['ADD', 'REPLACE'] },
        priority: { type: 'integer' },
        amount: { type: 'number' },
        percentage: { type: 'number' },
        effective_from: { type: 'string' },
        scope_venue_id: { type: 'string' },
        scope_class_id: { type: 'string' },
        scope_coach_id: { type: 'string' },
      },
      required: ['name', 'calculation_type', 'scope_type', 'merge_mode', 'priority', 'amount', 'effective_from'],
    },
    modules: ['payroll'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'payroll' }),
    async preview(_ctx, args) {
      const name = formatTitleCase(String(args.name ?? ''));
      return {
        ok: true,
        normalizedArgs: { ...args, name },
        preview: {
          title: `Tạo quy tắc lương "${name}"`,
          summary: `${String(args.calculation_type)} — ${formatVnd(Number(args.amount))} (${String(args.scope_type)}).`,
          fields: [
            { label: 'Tên quy tắc', value: name },
            { label: 'Cách tính', value: String(args.calculation_type) },
            { label: 'Phạm vi', value: String(args.scope_type) },
            { label: 'Mức tiền / %', value: args.calculation_type === 'PERCENT_REVENUE' ? `${args.percentage ?? 0}%` : formatVnd(Number(args.amount)) },
            { label: 'Hiệu lực từ', value: String(args.effective_from) },
          ],
          confirmLabel: 'Tạo quy tắc',
        },
      };
    },
    async execute(_ctx, args) {
      const res = await createSalaryRuleAction(args as unknown as CreateSalaryRuleInput);
      if (!res.success) return { ok: false, error: res.error || 'Không tạo được quy tắc lương.' };
      return { ok: true, mutated: true, outcome: 'created', label: String(args.name), summary: `Đã tạo quy tắc lương "${args.name}".`, modules: ['payroll'] };
    },
  },
  {
    name: 'update_salary_rule',
    description: 'Cập nhật quy tắc lương hiện có (yêu cầu xác nhận; Owner/Admin).',
    parameters: {
      type: 'object',
      properties: {
        rule_id: { type: 'string' },
        name: { type: 'string' },
        amount: { type: 'number' },
        percentage: { type: 'number' },
        priority: { type: 'integer' },
        effective_to: { type: 'string' },
      },
      required: ['rule_id'],
    },
    modules: ['payroll'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'payroll' }),
    async preview(_ctx, args) {
      if (!isValidUuid(args.rule_id)) return { ok: false, error: 'Thiếu rule_id.' };
      const normalized = {
        ...args,
        ...(typeof args.name === 'string' && args.name.trim() ? { name: formatTitleCase(args.name) } : {}),
      };
      return {
        ok: true,
        normalizedArgs: normalized,
        preview: {
          title: 'Cập nhật quy tắc lương',
          summary: `Cập nhật quy tắc ${args.rule_id}.`,
          fields: Object.entries(normalized).filter(([k]) => k !== 'rule_id').map(([label, value]) => ({ label, value: String(value) })),
          confirmLabel: 'Lưu quy tắc',
        },
      };
    },
    async execute(_ctx, args) {
      const { rule_id, ...rest } = args;
      const res = await updateSalaryRuleAction(String(rule_id), rest as Partial<CreateSalaryRuleInput>);
      if (!res.success) return { ok: false, error: res.error || 'Không cập nhật được quy tắc lương.' };
      return { ok: true, mutated: true, outcome: 'updated', label: 'Cập nhật quy tắc lương', summary: 'Đã cập nhật quy tắc lương.', modules: ['payroll'] };
    },
  },
  {
    name: 'deactivate_salary_rule',
    description: 'Tắt một quy tắc lương (yêu cầu xác nhận).',
    parameters: { type: 'object', properties: { rule_id: { type: 'string' } }, required: ['rule_id'] },
    modules: ['payroll'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'delete' }),
    async preview(_ctx, args) {
      if (!isValidUuid(args.rule_id)) return { ok: false, error: 'Thiếu rule_id.' };
      return { ok: true, normalizedArgs: args, preview: { title: 'Tắt quy tắc lương', summary: `Tắt quy tắc ${args.rule_id}.`, fields: [{ label: 'Mã quy tắc', value: args.rule_id }], confirmLabel: 'Tắt quy tắc' } };
    },
    async execute(_ctx, args) {
      const res = await deactivateSalaryRuleAction(String(args.rule_id));
      if (!res.success) return { ok: false, error: res.error || 'Không tắt được quy tắc lương.' };
      return { ok: true, mutated: true, outcome: 'updated', label: 'Tắt quy tắc lương', summary: 'Đã tắt quy tắc lương.', modules: ['payroll'] };
    },
  },
  {
    name: 'activate_salary_rule',
    description: 'Kích hoạt lại quy tắc lương đã tắt (yêu cầu xác nhận).',
    parameters: { type: 'object', properties: { rule_id: { type: 'string' } }, required: ['rule_id'] },
    modules: ['payroll'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'payroll' }),
    async preview(_ctx, args) {
      if (!isValidUuid(args.rule_id)) return { ok: false, error: 'Thiếu rule_id.' };
      return { ok: true, normalizedArgs: args, preview: { title: 'Kích hoạt lại quy tắc lương', summary: `Kích hoạt quy tắc ${args.rule_id}.`, fields: [{ label: 'Mã quy tắc', value: args.rule_id }], confirmLabel: 'Kích hoạt' } };
    },
    async execute(_ctx, args) {
      const res = await activateSalaryRuleAction(String(args.rule_id));
      if (!res.success) return { ok: false, error: res.error || 'Không kích hoạt được quy tắc lương.' };
      return { ok: true, mutated: true, outcome: 'updated', label: 'Kích hoạt quy tắc lương', summary: 'Đã kích hoạt lại quy tắc lương.', modules: ['payroll'] };
    },
  },
  {
    name: 'assign_salary_rule',
    description: 'Gán quy tắc lương cho một HLV (yêu cầu xác nhận).',
    parameters: { type: 'object', properties: { coach_id: { type: 'string' }, rule_id: { type: 'string' } }, required: ['coach_id', 'rule_id'] },
    modules: ['payroll'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'payroll' }),
    async preview(_ctx, args) {
      if (!isValidUuid(args.coach_id) || !isValidUuid(args.rule_id)) return { ok: false, error: 'Thiếu coach_id hoặc rule_id.' };
      return { ok: true, normalizedArgs: args, preview: { title: 'Gán quy tắc lương cho HLV', summary: 'Liên kết quy tắc lương vào hồ sơ HLV.', fields: [{ label: 'HLV', value: args.coach_id }, { label: 'Quy tắc', value: args.rule_id }], confirmLabel: 'Xác nhận gán' } };
    },
    async execute(_ctx, args) {
      const res = await assignRuleToCoachAction(String(args.coach_id), String(args.rule_id));
      if (!res.success) return { ok: false, error: res.error || 'Không gán được quy tắc.' };
      return { ok: true, mutated: true, outcome: 'updated', label: 'Gán quy tắc lương', summary: 'Đã gán quy tắc lương cho HLV.', modules: ['payroll'] };
    },
  },
  {
    name: 'unassign_salary_rule',
    description: 'Gỡ quy tắc lương khỏi HLV (yêu cầu xác nhận).',
    parameters: { type: 'object', properties: { coach_id: { type: 'string' }, rule_id: { type: 'string' } }, required: ['coach_id', 'rule_id'] },
    modules: ['payroll'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'delete' }),
    async preview(_ctx, args) {
      if (!isValidUuid(args.coach_id) || !isValidUuid(args.rule_id)) return { ok: false, error: 'Thiếu coach_id hoặc rule_id.' };
      return { ok: true, normalizedArgs: args, preview: { title: 'Gỡ quy tắc lương khỏi HLV', summary: 'Gỡ liên kết quy tắc lương khỏi HLV.', fields: [{ label: 'HLV', value: args.coach_id }, { label: 'Quy tắc', value: args.rule_id }], confirmLabel: 'Xác nhận gỡ' } };
    },
    async execute(_ctx, args) {
      const res = await unassignRuleFromCoachAction(String(args.coach_id), String(args.rule_id));
      if (!res.success) return { ok: false, error: res.error || 'Không gỡ được quy tắc.' };
      return { ok: true, mutated: true, outcome: 'deleted', label: 'Gỡ quy tắc lương', summary: 'Đã gỡ quy tắc lương khỏi HLV.', modules: ['payroll'] };
    },
  },
  {
    name: 'approve_legacy_salary_session',
    description: 'Duyệt ca lương cũ (trước payroll_cutover_month; yêu cầu xác nhận).',
    parameters: { type: 'object', properties: { session_id: { type: 'string' } }, required: ['session_id'] },
    modules: ['payroll'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'payroll' }),
    async preview(_ctx, args) {
      if (!isValidUuid(args.session_id)) return { ok: false, error: 'Thiếu session_id.' };
      return { ok: true, normalizedArgs: args, preview: { title: 'Duyệt ca lương (luồng cũ)', summary: `Tính và duyệt lương ca ${args.session_id}.`, fields: [{ label: 'Mã ca', value: args.session_id }], confirmLabel: 'Duyệt ca lương' } };
    },
    async execute(_ctx, args) {
      const res = await approveSalarySessionAction(String(args.session_id));
      if (!res.success) return { ok: false, error: res.error || 'Không duyệt được ca lương.' };
      return { ok: true, mutated: true, outcome: 'updated', label: 'Duyệt ca lương', summary: 'Đã duyệt ca lương (luồng cũ).', modules: ['payroll'] };
    },
  },
  {
    name: 'reject_legacy_salary_session',
    description: 'Từ chối ca lương cũ (trước payroll_cutover_month; yêu cầu xác nhận).',
    parameters: { type: 'object', properties: { session_id: { type: 'string' }, reason: { type: 'string' } }, required: ['session_id'] },
    modules: ['payroll'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'payroll' }),
    async preview(_ctx, args) {
      if (!isValidUuid(args.session_id)) return { ok: false, error: 'Thiếu session_id.' };
      return { ok: true, normalizedArgs: args, preview: { title: 'Từ chối ca lương (luồng cũ)', summary: `Từ chối ca ${args.session_id}.`, fields: [{ label: 'Mã ca', value: args.session_id }], confirmLabel: 'Từ chối' } };
    },
    async execute(_ctx, args) {
      const res = await rejectSalarySessionAction(String(args.session_id), typeof args.reason === 'string' ? args.reason : undefined);
      if (!res.success) return { ok: false, error: res.error || 'Không từ chối được ca lương.' };
      return { ok: true, mutated: true, outcome: 'updated', label: 'Từ chối ca lương', summary: 'Đã từ chối ca lương.', modules: ['payroll'] };
    },
  },
  {
    name: 'pay_legacy_salary_sessions',
    description: 'Thanh toán các ca lương đã duyệt theo luồng cũ (yêu cầu xác nhận).',
    parameters: {
      type: 'object',
      properties: { coach_id: { type: 'string' }, session_ids: { type: 'array', items: { type: 'string' } } },
      required: ['coach_id', 'session_ids'],
    },
    modules: ['payroll', 'finance'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'payroll' }),
    async preview(_ctx, args) {
      const ids = Array.isArray(args.session_ids) ? args.session_ids.filter(isValidUuid) : [];
      if (!isValidUuid(args.coach_id) || ids.length === 0) return { ok: false, error: 'Thiếu HLV hoặc danh sách ca.' };
      return { ok: true, normalizedArgs: { coach_id: args.coach_id, session_ids: ids }, preview: { title: `Chi lương ${ids.length} ca (luồng cũ)`, summary: `Thanh toán ${ids.length} ca đã duyệt cho HLV.`, fields: [{ label: 'Số ca', value: String(ids.length) }], confirmLabel: 'Xác nhận chi lương' } };
    },
    async execute(_ctx, args) {
      const res = await payCoachSalaryAction(String(args.coach_id), 0, args.session_ids as string[]);
      if (!res.success) return { ok: false, error: res.error || 'Không thanh toán được lương.' };
      return { ok: true, mutated: true, outcome: 'updated', label: 'Chi lương (luồng cũ)', summary: 'Đã thanh toán các ca lương đã duyệt.', modules: ['payroll', 'finance'] };
    },
  },
];
