'use server';

import { revalidatePath } from 'next/cache';
import { getCurrentOrganizationContext } from '@/services/organization.service';
import { calculateFixedMonthlySalary, calculateSessionSalary } from '@/services/salary-engine.service';
import { hasWorkspacePermission } from '@/utils/auth/workspace-permissions';
import { createAdminClient } from '@/utils/supabase/admin';
import { createClient } from '@/utils/supabase/server';
import type { CoachRole } from '@/types/salary';

const validMonth = (month: string) => /^20\d{2}-(0[1-9]|1[0-2])$/.test(month);

function refreshPayroll() {
  for (const path of ['/payroll', '/payroll/periods', '/my-earnings', '/finance']) revalidatePath(path);
}

export async function activatePayrollPeriodsAction(month: string) {
  const context = await getCurrentOrganizationContext();
  if (!context?.organization || context.membership?.role !== 'owner' || !validMonth(month)) {
    return { success: false, error: 'Chỉ chủ tổ chức được chọn kỳ bắt đầu.' };
  }
  const db = await createClient();
  const { error } = await db.rpc('activate_coach_payroll', { p_org_id: context.organization.id, p_month: month });
  if (error) return { success: false, error: error.code === 'P0001' ? error.message : 'Không bật được kỳ lương HLV.' };
  refreshPayroll();
  return { success: true };
}

export async function createPeriodAdjustmentAction(input: {
  month: string; coachId: string; kind: string; amount: number; reason: string; sourceMonth?: string; requestId: string;
}) {
  const context = await getCurrentOrganizationContext();
  if (!context?.organization || !hasWorkspacePermission(context, 'manage_payroll')) {
    return { success: false, error: 'Bạn không có quyền điều chỉnh lương.' };
  }
  const db = await createClient();
  const { error } = await db.rpc('create_period_salary_adjustment', {
    p_org_id: context.organization.id, p_month: input.month, p_coach_id: input.coachId, p_kind: input.kind,
    p_amount: input.amount, p_reason: input.reason, p_source_month: input.sourceMonth || null, p_request_id: input.requestId,
  });
  if (error) return { success: false, error: error.code === 'P0001' ? error.message : 'Không lưu được điều chỉnh.' };
  refreshPayroll();
  return { success: true };
}

export async function calculatePayrollPeriodAction(month: string) {
  const context = await getCurrentOrganizationContext();
  if (!context?.organization || !hasWorkspacePermission(context, 'manage_payroll')) {
    return { success: false, error: 'Bạn không có quyền lập bảng lương.' };
  }
  const org = context.organization;
  if (!validMonth(month) || !org.payroll_cutover_month || month < org.payroll_cutover_month) {
    return { success: false, error: 'Tháng đã chọn nằm ngoài phạm vi kỳ lương HLV mới.' };
  }

  try {
    const db = createAdminClient();
    const [year, index] = month.split('-').map(Number);
    const nextMonth = new Date(Date.UTC(year, index, 1)).toISOString().slice(0, 10);
    const existing = await db.from('payroll_periods').select('id, status').eq('organization_id', org.id).eq('month', month).maybeSingle();
    if (existing.error) throw existing.error;
    if (existing.data && ['approved', 'paid'].includes(existing.data.status)) return { success: false, error: 'Kỳ lương đã chốt.' };

    const adjustments = db.from('salary_adjustments').select('id, coach_id, amount, adjustment_type, reason, payroll_period_id, source_payroll_period_id')
      .eq('organization_id', org.id).eq('status', 'approved');
    const unassignedInMonth = `and(payroll_period_id.is.null,created_at.gte.${month}-01T00:00:00+07:00,created_at.lt.${nextMonth}T00:00:00+07:00)`;
    const [assignments, coaches, approvedAdjustments] = await Promise.all([
      db.from('session_coaches').select(`id, session_id, coach_id, assignment_role, revision, check_in_at, check_out_at,
        class_sessions!inner(date, status, attendance_revision, class_id, venue_classes(name))`)
        .eq('organization_id', org.id).eq('approval_status', 'approved').eq('status', 'checked_in').is('removed_at', null)
        .eq('class_sessions.status', 'checked_in').gte('class_sessions.date', `${month}-01`).lt('class_sessions.date', nextMonth),
      db.from('coaches').select('id').eq('organization_id', org.id).eq('status', 'active'),
      adjustments.or(existing.data ? `payroll_period_id.eq.${existing.data.id},${unassignedInMonth}` : unassignedInMonth),
    ]);
    for (const result of [assignments, coaches, approvedAdjustments]) if (result.error) throw result.error;

    const lines = [];
    const monthlyAmounts = new Map<string, number>();
    for (const coach of coaches.data ?? []) {
      const amount = await calculateFixedMonthlySalary(coach.id, org.id, month, db);
      monthlyAmounts.set(coach.id, amount);
      if (amount > 0) lines.push({ coach_id: coach.id, kind: 'MONTHLY', label: 'Lương cố định tháng', amount, snapshot: { month, amount } });
    }
    for (const assignment of assignments.data ?? []) {
      const recorded = assignment.class_sessions as unknown as { date: string; attendance_revision: number; venue_classes: { name: string } | null };
      const role = assignment.assignment_role as CoachRole;
      const result = await calculateSessionSalary(assignment.session_id, assignment.coach_id, org.id, { role, client: db });
      if (result.items.length === 0 && !monthlyAmounts.get(assignment.coach_id)) {
        return { success: false, error: `Thiếu quy tắc lương cho ca ${recorded.venue_classes?.name || assignment.session_id} ngày ${recorded.date}.` };
      }
      lines.push({
        coach_id: assignment.coach_id, assignment_id: assignment.id, kind: 'SESSION',
        label: `${recorded.date} · ${recorded.venue_classes?.name || 'Ca dạy'}`, amount: Math.round(result.final_amount),
        assignment_revision: assignment.revision, attendance_revision: recorded.attendance_revision,
        snapshot: { ...result.snapshot, check_in_at: assignment.check_in_at, check_out_at: assignment.check_out_at },
      });
    }
    for (const adjustment of approvedAdjustments.data ?? []) {
      const amount = Math.round(Number(adjustment.amount));
      lines.push({ coach_id: adjustment.coach_id, adjustment_id: adjustment.id, kind: 'ADJUSTMENT', label: adjustment.reason,
        amount: adjustment.adjustment_type === 'DEDUCTION' ? -Math.abs(amount) : amount, snapshot: adjustment });
    }

    const { error } = await db.rpc('store_coach_payroll_draft', { p_org_id: org.id, p_month: month, p_actor_id: context.membership?.user_id, p_lines: lines });
    if (error) return { success: false, error: error.code === 'P0001' ? error.message : 'Không lưu được bản nháp kỳ lương.' };
    refreshPayroll();
    return { success: true };
  } catch (error) {
    console.error('period payroll calculation failed', error instanceof Error ? error.name : 'database');
    return { success: false, error: 'Không tính được kỳ lương. Vui lòng kiểm tra đầu vào và thử lại.' };
  }
}

export async function closePayrollPeriodAction(month: string) {
  const context = await getCurrentOrganizationContext();
  if (!context?.organization || !validMonth(month) || !hasWorkspacePermission(context, 'manage_payroll')) {
    return { success: false, error: 'Bạn không có quyền chốt kỳ lương này.' };
  }
  const db = await createClient();
  const { error } = await db.rpc('close_coach_payroll_period', { p_org_id: context.organization.id, p_month: month });
  if (error) return { success: false, error: error.code === 'P0001' ? error.message : 'Không chốt được kỳ lương.' };
  refreshPayroll();
  return { success: true };
}

export async function disbursePayrollPeriodAction(month: string, coachId: string, reference: string) {
  const context = await getCurrentOrganizationContext();
  if (!context?.organization || !validMonth(month) || !hasWorkspacePermission(context, 'pay_payroll')) {
    return { success: false, error: 'Bạn không có quyền ghi nhận chi lương.' };
  }
  const db = await createClient();
  const { error } = await db.rpc('disburse_coach_payroll', { p_org_id: context.organization.id, p_month: month, p_coach_id: coachId, p_reference: reference });
  if (error) return { success: false, error: error.code === 'P0001' ? error.message : 'Chưa xác nhận được khoản chi. Vui lòng tải lại.' };
  refreshPayroll();
  return { success: true };
}
