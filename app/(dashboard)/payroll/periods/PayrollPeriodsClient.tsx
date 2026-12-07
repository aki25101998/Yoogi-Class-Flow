'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createClient } from '@/utils/supabase/client';
import { getBusinessDateString } from '@/utils/date';
import { PageHeader } from '@/app/components/ui/PageHeader';
import { Card, CardContent } from '@/app/components/ui/Card';
import { Button } from '@/app/components/ui/Button';
import { Input } from '@/app/components/ui/Input';
import { Badge } from '@/app/components/ui/Badge';
import { ExportButton } from '@/app/components/excel/ExportButton';
import { PayrollPeriodExportDef } from '@/services/excel/definitions/payroll.def';
import { activatePayrollPeriodsAction, calculatePayrollPeriodAction, closePayrollPeriodAction, disbursePayrollPeriodAction } from './actions';
import PayrollAdjustmentModal from './PayrollAdjustmentModal';

const currency = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const statusNames: Record<string, string> = { open: 'Đang mở', calculated: 'Bản nháp', approved: 'Đã chốt', paid: 'Đã chi' };

export default function PayrollPeriodsClient({ organizationId, cutover, canManage, canPay, canView, canActivate }: {
  organizationId: string; cutover?: string | null; canManage: boolean; canPay: boolean; canView: boolean; canActivate: boolean;
}) {
  const router = useRouter();
  const [month, setMonth] = useState(() => {
    const current = getBusinessDateString().slice(0, 7);
    return cutover && cutover > current ? cutover : current;
  });
  const [busy, setBusy] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean }>();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['coachPayrollPeriod', organizationId, month],
    enabled: !!cutover && !!month && month >= cutover,
    queryFn: async () => {
      const db = createClient();
      const { data: period, error } = await db.from('payroll_periods').select('id, status, total_amount').eq('organization_id', organizationId).eq('month', month).maybeSingle();
      if (error) throw error;
      if (!period) return null;
      const [lines, paid, names, reconciliation] = await Promise.all([
        db.from('coach_payroll_lines').select('id, coach_id, label, kind, amount').eq('organization_id', organizationId).eq('period_id', period.id).order('kind').order('label'),
        db.from('coach_payroll_disbursements').select('coach_id, amount').eq('organization_id', organizationId).eq('period_id', period.id),
        db.from('coaches').select('id, organization_members(profiles(name))').eq('organization_id', organizationId),
        db.rpc('reconcile_coach_payroll', { p_org_id: organizationId, p_period_id: period.id }),
      ]);
      for (const result of [lines, paid, names, reconciliation]) if (result.error) throw result.error;
      const coachNames = new Map((names.data ?? []).map(coach => [coach.id, (coach.organization_members as unknown as { profiles: { name: string } | null })?.profiles?.name]));
      const groups = new Map<string, NonNullable<typeof lines.data>>();
      for (const line of lines.data ?? []) {
        const group = groups.get(line.coach_id);
        if (group) group.push(line);
        else groups.set(line.coach_id, [line]);
      }
      const receipts = new Map((paid.data ?? []).map(row => [row.coach_id, Number(row.amount)]));
      return {
        period,
        groups: [...groups].map(([coachId, rows]) => ({ coachId, rows, name: coachNames.get(coachId) || 'Huấn luyện viên',
          total: rows.reduce((sum, line) => sum + Number(line.amount), 0), paid: receipts.has(coachId) })),
        paidAmount: [...receipts.values()].reduce((sum, value) => sum + value, 0),
        reconciliation: reconciliation.data as { recorded: number; ledger: number; discrepancies: number },
      };
    },
  });

  async function perform(action: () => Promise<{ success: boolean; error?: string }>, successMessage: string) {
    setBusy(true);
    setFeedback(undefined);
    try {
      const result = await action();
      setFeedback(result.success ? { message: successMessage } : { message: result.error ?? 'Thao tác chưa hoàn tất.', error: true });
      if (result.success && cutover) {
        await Promise.all([query.refetch(), queryClient.invalidateQueries({ queryKey: ['myEarnings', organizationId] })]);
      } else if (result.success) {
        router.refresh();
      }
    } catch {
      setFeedback({ message: 'Không xác nhận được kết quả. Hãy tải lại trước khi thực hiện tiếp.', error: true });
    } finally {
      setBusy(false);
    }
  }

  const data = query.data;
  const locked = data?.period.status === 'approved' || data?.period.status === 'paid';
  const exportRows = data?.groups.flatMap(group => group.rows.map(row => ({
    month, coach: group.name, label: row.label, amount: Number(row.amount),
    status: group.paid ? 'Đã chi' : locked ? 'Đã chốt' : 'Bản nháp',
  }))) ?? [];
  return (
    <div className="flex-col gap-6">
      <PageHeader title="Kỳ lương HLV" />
      <div className="flex gap-4" style={{ flexWrap: 'wrap' }}>
        {canView && <Link href="/payroll">{cutover ? 'Lịch sử lương theo ca' : 'Bảng lương theo ca hiện tại'}</Link>}
        {canManage && canView && <Link href="/payroll/salary-rules">Quy tắc lương</Link>}
        {canManage && canView && <Link href="/payroll/salary-profiles">Hồ sơ lương HLV</Link>}
      </div>
      {!cutover ? <>
        <p>Workspace chưa bật tính lương theo kỳ.</p>
        {canActivate && <>
          <Input type="month" label="Kỳ bắt đầu áp dụng" value={month} disabled={busy} onChange={event => setMonth(event.target.value)} />
          <Button disabled={busy || !month} onClick={() => {
            if (window.confirm(`Dùng kỳ lương HLV từ tháng ${month}? Các kỳ từ tháng này sẽ chuyển sang phiếu lương theo HLV.`)) {
              void perform(() => activatePayrollPeriodsAction(month), 'Đã bật kỳ lương HLV.');
            }
          }}>Bật kỳ lương HLV</Button>
        </>}
        {feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>}
      </> : (
        <>
          <Input type="month" label="Kỳ lương" value={month} min={cutover} disabled={busy} onChange={event => setMonth(event.target.value)} />
          {feedback && <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? 'text-danger' : 'text-success'}>{feedback.message}</p>}
          {query.isLoading && <p role="status">Đang tải kỳ lương…</p>}
          {query.isError && <p role="alert" className="text-danger">Không tải được kỳ lương.</p>}
          {!query.isLoading && !query.isError && month >= cutover && (
            <>
              <div className="flex gap-4">
                {canManage && !locked && <Button disabled={busy} onClick={() => perform(() => calculatePayrollPeriodAction(month), 'Đã cập nhật bản nháp.')}>Tính bản nháp</Button>}
                {canManage && !locked && <Button disabled={busy} variant="secondary" onClick={() => setAdjusting(true)}>Thêm điều chỉnh</Button>}
                {canManage && data?.period.status === 'calculated' && <Button disabled={busy} variant="secondary" onClick={() => {
                  if (window.confirm(`Chốt kỳ lương ${month} với tổng ${currency.format(Number(data.period.total_amount))}?`)) {
                    void perform(() => closePayrollPeriodAction(month), 'Đã chốt kỳ lương.');
                  }
                }}>Chốt kỳ</Button>}
              </div>
              {data && (
                <Card>
                  <CardContent>
                    <ExportButton data={exportRows} definition={PayrollPeriodExportDef} />
                    <Badge variant={locked ? 'success' : 'default'}>{statusNames[data.period.status] ?? data.period.status}</Badge>
                    <p>Tổng kỳ {currency.format(Number(data.period.total_amount))}</p>
                    <p>Đã ghi nhận chi {currency.format(data.paidAmount)} · Còn lại {currency.format(Number(data.period.total_amount) - data.paidAmount)}</p>
                    <p>Sổ quỹ {currency.format(Number(data.reconciliation.ledger))} · Chênh lệch {currency.format(data.reconciliation.recorded - data.reconciliation.ledger)}</p>
                    {data.reconciliation.discrepancies > 0 && <p role="alert" className="text-danger">{data.reconciliation.discrepancies} khoản chi cần đối soát.</p>}
                    {data.groups.map(group => (
                      <details key={group.coachId} className="py-2">
                        <summary>{group.name} · {currency.format(group.total)}{group.paid ? ' · Đã chi' : ''}</summary>
                        <ul>{group.rows.map(row => <li key={row.id}>{row.label} · {currency.format(Number(row.amount))}</li>)}</ul>
                        {canPay && locked && !group.paid && <Button size="sm" variant="secondary" disabled={busy} onClick={() => {
                          const reference = group.total === 0 ? '' : window.prompt('Nhập mã chứng từ sau khi đã thanh toán ngoài hệ thống')?.trim();
                          if (reference !== undefined && (reference || group.total === 0)) {
                            void perform(() => disbursePayrollPeriodAction(month, group.coachId, reference), 'Đã ghi nhận khoản chi.');
                          }
                        }}>Ghi nhận chi</Button>}
                      </details>
                    ))}
                  </CardContent>
                </Card>
              )}
            </>
          )}
        </>
      )}
      {adjusting && <PayrollAdjustmentModal organizationId={organizationId} month={month} onClose={() => setAdjusting(false)}
        onSaved={() => {
          setAdjusting(false);
          setFeedback({ message: 'Đã lưu điều chỉnh. Hãy tính lại bản nháp trước khi chốt.' });
          void query.refetch();
        }} />}
    </div>
  );
}
