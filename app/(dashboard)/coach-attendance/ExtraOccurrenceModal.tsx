'use client';

import { type FormEvent, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { createClient } from '@/utils/supabase/client';
import type { ClassSession } from '@/services/session.service';
import { Button } from '@/app/components/ui/Button';
import { Input, Select } from '@/app/components/ui/Input';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/app/components/ui/Modal';
import { createExtraOccurrenceAction } from '../dashboard/actions';

export default function ExtraOccurrenceModal({ organizationId, date, previous, onClose, onSaved }: {
  organizationId: string; date: string; previous?: ClassSession; onClose: () => void; onSaved: (date: string) => void;
}) {
  const requestId = useRef<string>(undefined);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const options = useQuery({
    queryKey: ['extraOccurrenceOptions', organizationId],
    queryFn: async () => {
      const db = createClient();
      const [classes, coaches] = await Promise.all([
        db.from('venue_classes').select('id, name, venues(name)').eq('organization_id', organizationId).eq('status', 'active').order('name'),
        db.from('coaches').select('id, organization_members(profiles(name))').eq('organization_id', organizationId).eq('status', 'active'),
      ]);
      if (classes.error || coaches.error) throw classes.error ?? coaches.error;
      return {
        classes: (classes.data ?? []).map(row => {
          const venue = row.venues as { name: string } | { name: string }[] | null;
          const venueName = Array.isArray(venue) ? venue[0]?.name : venue?.name;
          return { value: row.id, label: venueName ? `${row.name} · ${venueName}` : row.name };
        }),
        coaches: (coaches.data ?? []).map(row => ({ id: row.id, name: (row.organization_members as unknown as { profiles: { name: string } | null })?.profiles?.name || row.id })),
      };
    },
  });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const date = String(form.get('date'));
    const primary = String(form.get('primary'));
    const assistants = form.getAll('assistant').map(String).filter(id => id !== primary);
    requestId.current ??= crypto.randomUUID();
    setPending(true);
    setError('');
    try {
      const result = await createExtraOccurrenceAction({
        classId: previous?.classId ?? String(form.get('class')),
        date, start: String(form.get('start')), end: String(form.get('end')), coaches: [primary, ...assistants],
        requestId: requestId.current, reason: String(form.get('reason')),
        previous: previous ? { date: previous.date, scheduleId: previous.scheduleId, sessionId: previous.sessionId } : undefined,
      });
      if (result.success) onSaved(date);
      else setError(result.error ?? 'Không lưu được ca dạy.');
    } catch {
      setError('Chưa xác nhận được ca. Vui lòng thử lại để kiểm tra kết quả.');
    } finally {
      setPending(false);
    }
  }

  return <Modal isOpen onClose={() => { if (!pending) onClose(); }}>
    <ModalHeader title={previous ? 'Đổi giờ ca dạy' : 'Thêm ca bổ sung'} onClose={pending ? undefined : onClose} />
    <ModalBody>
      {options.isLoading && <p>Đang tải danh sách…</p>}
      {options.isError && <p role="alert">Không tải được lớp và HLV.</p>}
      {options.data && <form id="extra-occurrence" className="flex-col gap-4" onSubmit={submit}>
        {previous ? <strong>{previous.className}</strong> : <Select label="Lớp" name="class" required options={[{ value: '', label: 'Chọn lớp' }, ...options.data.classes]} />}
        <Input type="date" name="date" label="Ngày dạy" defaultValue={date} required />
        <Input type="time" name="start" label="Bắt đầu" defaultValue={previous?.startTime} required />
        <Input type="time" name="end" label="Kết thúc" defaultValue={previous?.endTime} required />
        <Select label="HLV chính" name="primary" required defaultValue={previous?.currentCoachId ?? ''}
          options={[{ value: '', label: 'Chọn HLV' }, ...options.data.coaches.map(coach => ({ value: coach.id, label: coach.name }))]} />
        <fieldset>
          <legend>Trợ giảng</legend>
          {options.data.coaches.map(coach => <label key={coach.id} className="flex gap-2">
            <input type="checkbox" name="assistant" value={coach.id} defaultChecked={!!previous?.coaches.some(row => row.coachId === coach.id && row.coachId !== previous.currentCoachId && row.status !== 'replaced')} />
            {coach.name}
          </label>)}
        </fieldset>
        <Input name="reason" label="Lý do" required maxLength={500} />
        {error && <p role="alert" className="text-danger">{error}</p>}
      </form>}
    </ModalBody>
    <ModalFooter>
      <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>Hủy</Button>
      <Button type="submit" form="extra-occurrence" isLoading={pending} disabled={!options.data}>Lưu ca</Button>
    </ModalFooter>
  </Modal>;
}
