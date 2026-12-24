'use client';

import { useEffect, useState } from 'react';
import { NavigationLink as Link } from '@/app/components/ui/NavigationLink';
import { useDashboardContext } from '../DashboardProvider';
import { getBusinessDateString, parseBusinessDate, calculateDuration, formatBusinessTime } from '@/utils/date';
import { useTodaySessions } from '@/hooks/useTodaySessions';
import { recordCoachAttendanceAction, requestCoachAttendanceAction } from '../dashboard/actions';
import type { ClassSession } from '@/services/session.service';
import { useQueryClient } from '@tanstack/react-query';
import { getAttendanceHref } from '@/utils/attendance-navigation';
import { getCoachAttendanceWindow } from '@/utils/coach-attendance-window';
import { canManageCoachAttendance } from '@/utils/auth/workspace-home';

// UI Components
import { PageHeader } from '@/app/components/ui/PageHeader';
import { Card, CardContent } from '@/app/components/ui/Card';
import { EmptyState } from '@/app/components/ui/EmptyState';
import { Button } from '@/app/components/ui/Button';
import { Badge } from '@/app/components/ui/Badge';
import { Input } from '@/app/components/ui/Input';
import styles from '@/app/styles/page-standard.module.css';

export default function MyCheckinClient({ todayView = false }: { todayView?: boolean }) {
  const { context } = useDashboardContext();
  const organizationId = context?.organization?.id;
  const coachId = context?.coach?.id;

  const today = getBusinessDateString();
  const [selectedDate, setSelectedDate] = useState('');
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const dateStr = selectedDate || today;
  const displayDate = parseBusinessDate(dateStr).toLocaleDateString('vi-VN', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  const title = todayView ? 'Hôm nay' : 'Chấm công HLV';

  // Fetch only sessions for this coach
  const { sessions, isLoading, error, refetch } = useTodaySessions(coachId ? organizationId : undefined, dateStr, coachId);
  const queryClient = useQueryClient();

  const [pendingSession, setPendingSession] = useState<string>();
  const [feedback, setFeedback] = useState<{ message: string; error: boolean }>();

  const refreshAttendance = () => Promise.all(['todaySessions', 'myAttendance', 'mySchedule', 'attendanceData'].map(key => (
    queryClient.invalidateQueries({ queryKey: [key, organizationId] })
  )));

  const handleAttendance = async (session: ClassSession, operation: 'check_in' | 'check_out') => {
    setPendingSession(session.sessionId ?? session.scheduleId);
    setFeedback(undefined);
    try {
      const result = await recordCoachAttendanceAction(session.classId, session.date, operation, session.scheduleId, session.sessionId);
      if (result.success) await refreshAttendance();
      setFeedback({
        error: !result.success,
        message: result.success ? (operation === 'check_in' ? 'Đã ghi giờ vào.' : 'Đã ghi giờ ra.')
          : result.error ?? 'Chưa xác nhận được chấm công.',
      });
    } catch {
      setFeedback({ error: true, message: 'Kết nối bị gián đoạn. Hãy thử lại để xác nhận giờ đã ghi.' });
    } finally {
      setPendingSession(undefined);
    }
  };

  const handleRequest = async (session: ClassSession) => {
    const reason = window.prompt('Ghi lý do cần bổ sung công hoặc xin nghỉ')?.trim();
    if (!reason) return;
    setPendingSession(session.sessionId ?? session.scheduleId);
    try {
      const result = await requestCoachAttendanceAction(session.classId, session.date, reason, session.scheduleId, session.sessionId);
      if (result.success) await refreshAttendance();
      setFeedback({ error: !result.success, message: result.success ? 'Đã gửi yêu cầu.' : result.error ?? 'Không gửi được yêu cầu.' });
    } catch {
      setFeedback({ error: true, message: 'Chưa xác nhận được yêu cầu. Vui lòng thử lại.' });
    } finally {
      setPendingSession(undefined);
    }
  };

  const sessionCards = sessions.map(session => {
    const window = getCoachAttendanceWindow(session.date, session.startTime, session.endTime);
    const awaitingCheckIn = session.status === 'pending' || session.status === 'scheduled';
    const canCheckIn = awaitingCheckIn && !!window && now >= window.checkInOpens && now < window.end;
    const canCheckOut = session.status === 'checked_in' && !!session.checkInTime && !session.checkOutTime && !!window && now <= window.checkOutCloses;
    const canMarkStudents = session.status === 'checked_in' && !!session.sessionId;
    const order = canCheckOut || (canMarkStudents && !session.studentsMarked) ? 0 : canCheckIn ? 1 : awaitingCheckIn && window && now < window.checkInOpens ? 2 : 3;
    return { session, window, awaitingCheckIn, canCheckIn, canCheckOut, canMarkStudents, order };
  }).sort((first, second) => first.order - second.order);

  if (!coachId) {
    return (
      <div className="flex-col gap-6">
        <PageHeader title={title} description={displayDate} />
        <Card>
          <CardContent>
            <p className="text-danger">Bạn chưa được liên kết với hồ sơ HLV nào trong hệ thống.</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex-col gap-6">
      <PageHeader 
        title={title}
        description={displayDate}
        primaryAction={!todayView ? <div className={styles.sessionActions}>
          <Link href="/my-attendance" className={styles.actionBtnSecondary}>Lịch sử chấm công</Link>
          {canManageCoachAttendance(context) && <Link href="/coach-attendance" className={styles.actionBtnSecondary}>Duyệt công HLV</Link>}
        </div> : undefined}
      />
      
      <div className={styles.listContainer}>
        <div className={styles.sectionHeader}>
          <h3 className={styles.sectionTitle}>Ca dạy của bạn ({sessions.length})</h3>
          <Button variant="ghost" size="sm" onClick={() => refetch()} leftIcon={<span className="material-icons-round">refresh</span>}>Làm mới</Button>
        </div>
        {!todayView && (
          <Input type="date" label="Ngày dạy" max={today} value={dateStr} disabled={!!pendingSession}
            onChange={event => { setSelectedDate(event.target.value); setFeedback(undefined); }} />
        )}
        {feedback && <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? 'text-danger' : 'text-success'}>{feedback.message}</p>}

        {isLoading ? (
          <div className="animate-pulse space-y-4">
            <div className="h-24 bg-surface-hover rounded w-full"></div>
            <div className="h-24 bg-surface-hover rounded w-full"></div>
          </div>
        ) : error ? (
          <p role="alert" className="text-danger">Không tải được lịch dạy. Vui lòng làm mới.</p>
        ) : sessions.length === 0 ? (
          <EmptyState 
            title="Không có lịch dạy"
            description="Bạn không có lịch dạy vào ngày đã chọn."
            icon="event_busy"
          />
        ) : (
          <div className={styles.sessionList}>
            {sessionCards.map(({ session: s, window, awaitingCheckIn, canCheckIn, canCheckOut, canMarkStudents }) => {
              const durationStr = calculateDuration(s.startTime, s.endTime);
              const rawName = s.className || 'Lớp võ thuật';
              const displayName = rawName.toLowerCase().startsWith('lớp') ? rawName : `Lớp ${rawName}`;
              const own = s.coaches.find(coach => coach.coachId === coachId);
              const pending = pendingSession === (s.sessionId ?? s.scheduleId);

              return (
                <div key={s.sessionId ?? s.scheduleId} className={styles.sessionCard}>
                  <div className={styles.sessionLeft}>
                    {/* Time Box */}
                    <div className={styles.sessionTimeBox}>
                      <div className={styles.sessionTimeRange}>
                        {s.startTime.slice(0, 5)} – {s.endTime.slice(0, 5)}
                      </div>
                      {durationStr && (
                        <div className={styles.sessionDuration}>{durationStr}</div>
                      )}
                    </div>

                    {/* Main Info */}
                    <div className={styles.sessionMainInfo}>
                      <h3 className={styles.sessionVenueTitle}>{displayName}</h3>
                      <p className="text-secondary text-sm">{s.venueName || 'Trụ sở chính'}</p>
                      <div className={styles.sessionCategoryRow}>
                        {own?.isSubstitute && (
                          <span className={styles.substituteChip}>
                            Dạy thay HLV {s.originalCoachName}
                          </span>
                        )}
                        {s.status === 'checked_in' && <Badge variant="success">{s.checkOutTime ? 'Đã ghi giờ ra' : 'Đã ghi giờ vào'}</Badge>}
                        {s.status === 'replaced' && <Badge variant="warning">Đã đổi HLV</Badge>}
                        {s.status === 'absent' && <Badge variant="danger">Vắng</Badge>}
                        {s.status === 'excused' && <Badge variant="warning">Có phép</Badge>}
                        {s.status === 'approved' && <Badge variant="primary">Đã Duyệt</Badge>}
                        {s.status === 'paid' && <Badge variant="primary">Đã Thanh Toán</Badge>}
                        {s.status === 'cancelled' && <Badge variant="danger">Đã Hủy</Badge>}
                        {awaitingCheckIn && <Badge variant="default">Chưa ghi giờ vào</Badge>}
                        {s.studentsMarked && <Badge variant="success">Đã điểm danh học viên</Badge>}
                      </div>
                      {s.checkInTime && <p className="text-sm">Giờ vào {formatBusinessTime(s.checkInTime)}</p>}
                      {s.checkOutTime && <p className="text-sm">Giờ ra {formatBusinessTime(s.checkOutTime)}</p>}
                      {awaitingCheckIn && window && now < window.checkInOpens && <p className="text-secondary text-sm">Mở ghi giờ vào lúc {formatBusinessTime(new Date(window.checkInOpens))}</p>}
                      {awaitingCheckIn && window && now >= window.end && <p className="text-secondary text-sm">Đã hết thời gian ghi giờ vào</p>}
                      {own?.requestReason && <Badge variant="warning">Đang chờ xử lý yêu cầu</Badge>}
                      {own?.approvalStatus === 'approved' && <Badge variant="success">Đã duyệt công</Badge>}
                      {own?.approvalStatus === 'rejected' && <Badge variant="danger">Công bị từ chối</Badge>}
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div className={styles.sessionActions}>
                    {canCheckIn && (
                      <button
                        type="button"
                        className={styles.actionBtnTeal}
                        disabled={!!pendingSession}
                        onClick={() => handleAttendance(s, 'check_in')}
                      >
                        <span aria-hidden="true" className="material-icons-round text-sm">check_circle</span>
                        <span>{pending ? 'Đang ghi giờ' : 'Ghi giờ vào'}</span>
                      </button>
                    )}
                    {canMarkStudents && (
                      <Link
                        href={getAttendanceHref(s)}
                        className={s.studentsMarked ? styles.actionBtnSecondary : styles.actionBtnPrimary}
                      >
                        <span aria-hidden="true" className="material-icons-round text-sm">fact_check</span>
                        <span>{s.studentsMarked ? 'Xem điểm danh' : 'Điểm danh học viên'}</span>
                      </Link>
                    )}
                    {canCheckOut && (
                      <button type="button" className={s.studentsMarked ? styles.actionBtnTeal : styles.actionBtnSecondary} disabled={!!pendingSession}
                        onClick={() => handleAttendance(s, 'check_out')}>
                        {pending ? 'Đang ghi giờ' : 'Ghi giờ ra'}
                      </button>
                    )}
                    {['pending', 'scheduled', 'checked_in'].includes(s.status) && own?.approvalStatus !== 'approved' && !own?.requestReason && (
                      <button type="button" className={styles.actionBtnSecondary} disabled={!!pendingSession} onClick={() => handleRequest(s)}>
                        Gửi yêu cầu về ca
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {todayView && (
          <div className={styles.sessionActions}>
            <Link href="/my-schedule" className={styles.actionBtnSecondary}>Lịch tuần</Link>
            <Link href="/my-checkin" className={styles.actionBtnSecondary}>Chọn ngày khác</Link>
            <Link href="/my-attendance" className={styles.actionBtnSecondary}>Lịch sử chấm công</Link>
          </div>
        )}
      </div>
    </div>
  );
}
