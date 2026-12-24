'use client';

import { type FormEvent, useState } from 'react';
import { useDashboardContext } from '../DashboardProvider';
import { useTodaySessions } from '@/hooks/useTodaySessions';
import { formatBusinessTime, getBusinessDateString } from '@/utils/date';
import { hasWorkspacePermission } from '@/utils/auth/workspace-permissions';
import type { ClassSession, SessionCoach } from '@/services/session.service';
import { PageHeader } from '@/app/components/ui/PageHeader';
import { Badge } from '@/app/components/ui/Badge';
import { Button } from '@/app/components/ui/Button';
import { Card, CardContent } from '@/app/components/ui/Card';
import { Input, Select } from '@/app/components/ui/Input';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/app/components/ui/Modal';
import { ExportButton } from '@/app/components/excel/ExportButton';
import { NavigationLink as Link } from '@/app/components/ui/NavigationLink';
import { prepareCoachAttendanceAction, reviewCoachAttendanceAction } from '../dashboard/actions';
import ExtraOccurrenceModal from './ExtraOccurrenceModal';
import styles from '@/app/styles/page-standard.module.css';

type Outcome = 'checked_in' | 'absent' | 'excused';
const attendanceExport = {
  sheetName: 'Bang_Cong_HLV', filenamePrefix: 'Bang_Cong_HLV', columns: [
    { key: 'date', label: 'Ngày' }, { key: 'venue', label: 'Địa điểm' }, { key: 'className', label: 'Lớp' },
    { key: 'coach', label: 'Huấn luyện viên' }, { key: 'checkIn', label: 'Giờ vào' }, { key: 'checkOut', label: 'Giờ ra' },
    { key: 'outcome', label: 'Kết quả' }, { key: 'review', label: 'Duyệt công' },
  ],
};

export default function CoachAttendanceClient() {
  const { context } = useDashboardContext();
  const canReview = hasWorkspacePermission(context, 'manage_attendance');
  const canSchedule = hasWorkspacePermission(context, 'manage_schedule');
  const [date, setDate] = useState(getBusinessDateString);
  const { sessions, isLoading, error, refetch } = useTodaySessions(context?.organization?.id, date);
  const [selected, setSelected] = useState<SessionCoach>();
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [coachFilter, setCoachFilter] = useState('');
  const [venueFilter, setVenueFilter] = useState('');
  const [pendingOnly, setPendingOnly] = useState(false);
  const [extraModal, setExtraModal] = useState<{ previous?: ClassSession }>();
  const venues = new Map(sessions.filter(session => session.venueId).map(session => [session.venueId, session.venueName]));
  const coaches = new Map(sessions.flatMap(session => session.coaches.map(coach => [coach.coachId, coach.coachName] as const)));
  const visible = sessions.filter(session => !venueFilter || session.venueId === venueFilter).map(session => ({
    session,
    coaches: session.coaches.filter(coach => (!coachFilter || coach.coachId === coachFilter)
      && (!pendingOnly || (session.status !== 'cancelled' && (coach.approvalStatus === 'pending' || session.isVirtual) && coach.status !== 'replaced'))),
  })).filter(row => row.coaches.length || (!coachFilter && !pendingOnly));
  const exportRows = visible.flatMap(({ session, coaches }) => coaches.map(coach => ({
    date: session.date, venue: session.venueName, className: session.className, coach: coach.coachName,
    checkIn: coach.checkInTime ? formatBusinessTime(coach.checkInTime) : '', checkOut: coach.checkOutTime ? formatBusinessTime(coach.checkOutTime) : '',
    outcome: session.status === 'cancelled' ? 'Đã hủy' : coach.status === 'absent' ? 'Vắng' : coach.status === 'excused' ? 'Có phép'
      : coach.status === 'replaced' ? 'Đã đổi HLV' : coach.status === 'checked_in' ? 'Có mặt' : 'Chưa vào',
    review: coach.approvalStatus === 'approved' ? 'Đã duyệt' : coach.approvalStatus === 'rejected' ? 'Từ chối' : 'Chờ duyệt',
  })));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected?.assignmentId || selected.revision === undefined) return;

    const form = new FormData(event.currentTarget);
    const decision = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'reject' ? 'reject' : 'approve';
    const outcome = form.get('outcome') as Outcome;
    const checkIn = form.get('check-in');
    const checkOut = form.get('check-out');
    setPending(true);
    setFeedback('');
    try {
      const result = await reviewCoachAttendanceAction({
        assignmentId: selected.assignmentId,
        revision: selected.revision,
        decision,
        outcome,
        checkIn: typeof checkIn === 'string' && checkIn ? `${checkIn}+07:00` : undefined,
        checkOut: typeof checkOut === 'string' && checkOut ? `${checkOut}+07:00` : undefined,
        reason: String(form.get('reason') ?? ''),
      });
      if (!result.success) {
        setFeedback(result.error || 'Không lưu được kết quả duyệt.');
        return;
      }
      setSelected(undefined);
      await refetch();
    } catch {
      setFeedback('Chưa xác nhận được thay đổi. Hãy tải lại danh sách.');
    } finally {
      setPending(false);
    }
  }

  async function prepare(session: ClassSession) {
    if (!session.scheduleId) return;
    setPending(true);
    setFeedback('');
    try {
      const result = await prepareCoachAttendanceAction(session.classId, session.date, session.scheduleId);
      if (!result.success) setFeedback(result.error ?? 'Không tạo được ca.');
      else await refetch();
    } catch {
      setFeedback('Không xác nhận được ca mới. Hãy tải lại.');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex-col gap-6">
      <PageHeader title="Duyệt công HLV" primaryAction={context?.coach?.id
        ? <Link href="/my-checkin" className={styles.actionBtnSecondary}>Check-in của tôi</Link> : undefined} />
      <div className="flex gap-4" style={{ flexWrap: 'wrap', alignItems: 'end' }}>
        <Input type="date" label="Ngày dạy" value={date} onChange={event => { setDate(event.target.value); setCoachFilter(''); setVenueFilter(''); }} />
        <Select label="Địa điểm" value={venueFilter} onChange={event => setVenueFilter(event.target.value)}
          options={[{ value: '', label: 'Tất cả địa điểm' }, ...[...venues].map(([value, label]) => ({ value, label }))]} />
        <Select label="Huấn luyện viên" value={coachFilter} onChange={event => setCoachFilter(event.target.value)}
          options={[{ value: '', label: 'Tất cả HLV' }, ...[...coaches].map(([value, label]) => ({ value, label }))]} />
        <label className="flex gap-2"><input type="checkbox" checked={pendingOnly} onChange={event => setPendingOnly(event.target.checked)} />Chờ duyệt</label>
        {canReview && <ExportButton data={exportRows} definition={attendanceExport} />}
        {canSchedule && <Button type="button" onClick={() => setExtraModal({})}>Thêm ca bổ sung</Button>}
      </div>
      {isLoading && <p role="status">Đang tải các ca dạy…</p>}
      {error && <p role="alert" className="text-danger">Không tải được dữ liệu. <Button type="button" onClick={() => refetch()}>Thử lại</Button></p>}
      {!selected && feedback && <p role="alert" className="text-danger">{feedback}</p>}
      {!isLoading && !error && !visible.length && <p>Không có ca dạy phù hợp.</p>}
      {visible.map(({ session, coaches }) => (
        <Card key={session.sessionId ?? session.scheduleId}>
          <CardContent>
            <h2>{session.className} · {session.startTime} – {session.endTime}</h2>
            {session.venueName && <p>{session.venueName}</p>}
            {session.status === 'cancelled' && <Badge variant="danger">Đã hủy</Badge>}
            {!coaches.length && <p>Chưa phân công HLV.</p>}
            {canSchedule && (session.status === 'pending' || session.status === 'scheduled') && (
              <Button type="button" size="sm" variant="secondary" onClick={() => setExtraModal({ previous: session })}>Đổi giờ ca</Button>
            )}
            {canReview && session.isVirtual && session.coaches.length > 0 && (
              <Button type="button" disabled={pending} variant="secondary" onClick={() => prepare(session)}>Mở ca để nhập công</Button>
            )}
            {coaches.map(coach => (
              <div key={coach.coachId} className="flex-col gap-2 py-2">
                <strong>{coach.coachName || 'Huấn luyện viên'}</strong>
                <p>Giờ vào {coach.checkInTime ? formatBusinessTime(coach.checkInTime) : '—'} · Giờ ra {coach.checkOutTime ? formatBusinessTime(coach.checkOutTime) : '—'}</p>
                {!!coach.lateMinutes && coach.lateMinutes > 10 && <Badge variant="warning">Muộn {coach.lateMinutes} phút</Badge>}
                {!!coach.earlyLeaveMinutes && <Badge variant="warning">Ra sớm {coach.earlyLeaveMinutes} phút</Badge>}
                {coach.requestReason && <p>Yêu cầu của HLV — {coach.requestReason}</p>}
                {coach.approvalStatus === 'approved' && <Badge variant="success">{coach.status === 'absent' ? 'Vắng' : coach.status === 'excused' ? 'Có phép' : 'Đã duyệt'}</Badge>}
                {coach.approvalStatus === 'rejected' && <Badge variant="danger">Đã từ chối</Badge>}
                {coach.status === 'replaced' && <Badge variant="warning">Đã đổi HLV</Badge>}
                {!canReview || session.status === 'cancelled' || coach.status === 'replaced' || coach.approvalStatus !== 'pending' ? null : (
                  <Button type="button" size="sm" variant="secondary" onClick={() => { setSelected(coach); setFeedback(''); }}>Duyệt công</Button>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      ))}
      {selected && (
        <Modal isOpen onClose={() => { if (!pending) setSelected(undefined); }}>
          <ModalHeader title={`Duyệt công ${selected.coachName}`} onClose={pending ? undefined : () => setSelected(undefined)} />
          <ModalBody>
            <form id="coach-attendance-review" onSubmit={submit} className="flex-col gap-4">
              <Select name="outcome" label="Kết quả" defaultValue="checked_in" options={[
                { value: 'checked_in', label: 'Có mặt' }, { value: 'absent', label: 'Vắng' }, { value: 'excused', label: 'Có phép' },
              ]} />
              <Input type="datetime-local" name="check-in" label="Giờ vào điều chỉnh (giờ Việt Nam)" />
              <Input type="datetime-local" name="check-out" label="Giờ ra điều chỉnh (giờ Việt Nam)" />
              <Input name="reason" label="Lý do điều chỉnh hoặc từ chối" maxLength={500} />
              {feedback && <p role="alert" className="text-danger">{feedback}</p>}
            </form>
          </ModalBody>
          <ModalFooter>
            <Button type="submit" form="coach-attendance-review" value="reject" variant="secondary" disabled={pending}>Từ chối</Button>
            <Button type="submit" form="coach-attendance-review" value="approve" isLoading={pending}>Duyệt</Button>
          </ModalFooter>
        </Modal>
      )}
      {extraModal && context?.organization?.id && (
        <ExtraOccurrenceModal organizationId={context.organization.id} date={date} previous={extraModal.previous}
          onClose={() => setExtraModal(undefined)} onSaved={savedDate => {
            setExtraModal(undefined);
            setCoachFilter('');
            setVenueFilter('');
            if (savedDate === date) void refetch();
            else setDate(savedDate);
          }} />
      )}
    </div>
  );
}
