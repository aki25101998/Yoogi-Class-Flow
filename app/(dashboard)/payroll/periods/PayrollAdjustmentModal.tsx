'use client';

import { type FormEvent, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { createClient } from '@/utils/supabase/client';
import { Button } from '@/app/components/ui/Button';
import { Input, Select } from '@/app/components/ui/Input';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/app/components/ui/Modal';
import { createPeriodAdjustmentAction } from './actions';

export default function PayrollAdjustmentModal({ month, organizationId, onClose, onSaved }: {
  month: string; organizationId: string; onClose: () => void; onSaved: () => void;
}) {
  const requestId = useRef<string>(undefined);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const coaches = useQuery({
    queryKey: ['payrollAdjustmentCoaches', organizationId],
    queryFn: async () => {
      const db = createClient();
      const { data, error } = await db.from('coaches').select('id, organization_members(profiles(name))').eq('organization_id', organizationId);
      if (error) throw error;
      return (data ?? []).map(row => ({ value: row.id,
        label: (row.organization_members as unknown as { profiles: { name: string } | null })?.profiles?.name || row.id }));
    },
  });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    requestId.current ??= crypto.randomUUID();
    setPending(true);
    setError('');
    try {
      const result = await createPeriodAdjustmentAction({
        month, coachId: String(form.get('coach')), kind: String(form.get('kind')), amount: Number(form.get('amount')),
        reason: String(form.get('reason')), sourceMonth: String(form.get('source') || ''), requestId: requestId.current,
      });
      if (result.success) onSaved();
      else setError(result.error ?? 'Không lưu được điều chỉnh.');
    } catch {
      setError('Chưa xác nhận được điều chỉnh. Vui lòng thử lại.');
    } finally {
      setPending(false);
    }
  }

  return <Modal isOpen onClose={() => { if (!pending) onClose(); }}>
    <ModalHeader title={`Điều chỉnh kỳ ${month}`} onClose={pending ? undefined : onClose} />
    <ModalBody>
      {coaches.isLoading && <p role="status">Đang tải danh sách HLV…</p>}
      {coaches.isError && <p role="alert">Không tải được danh sách HLV.</p>}
      {coaches.data && <form id="payroll-adjustment" onSubmit={submit} className="flex-col gap-4">
        <Select name="coach" label="Huấn luyện viên" required options={[{ value: '', label: 'Chọn HLV' }, ...coaches.data]} />
        <Select name="kind" label="Loại điều chỉnh" options={[
          { value: 'BONUS', label: 'Thưởng' }, { value: 'ALLOWANCE', label: 'Phụ cấp' },
          { value: 'DEDUCTION', label: 'Khấu trừ' }, { value: 'CORRECTION', label: 'Trả bổ sung' },
        ]} />
        <Input type="number" name="amount" label="Số tiền (VND)" min={1} max={999999999999} step={1} required />
        <Input type="month" name="source" label="Kỳ đã chốt cần đối chiếu (nếu có)" />
        <Input name="reason" label="Lý do" required maxLength={500} />
        {error && <p role="alert" className="text-danger">{error}</p>}
      </form>}
    </ModalBody>
    <ModalFooter>
      <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>Hủy</Button>
      <Button type="submit" form="payroll-adjustment" isLoading={pending} disabled={!coaches.data}>Lưu điều chỉnh</Button>
    </ModalFooter>
  </Modal>;
}
