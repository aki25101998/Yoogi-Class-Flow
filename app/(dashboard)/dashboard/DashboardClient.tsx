'use client';

import { useState } from 'react';
import { NavigationLink as Link } from '@/app/components/ui/NavigationLink';
import { useDashboardContext } from '../DashboardProvider';
import { useDashboardStats } from '@/hooks/useDashboardStats';
import { useTodaySessions } from '@/hooks/useTodaySessions';
import { cancelSessionAction, overrideCoachAction } from './actions';
import { hasWorkspacePermission } from '@/utils/auth/workspace-permissions';
import type { ClassSession } from '@/services/session.service';
import { createClient } from '@/utils/supabase/client';
import { getBusinessDate, getBusinessDateString, calculateDuration } from '@/utils/date';
import { getAttendanceHref } from '@/utils/attendance-navigation';
import styles from '@/app/styles/page-standard.module.css';
import dashboardStyles from './Dashboard.module.css';
import MyCheckinClient from '../my-checkin/MyCheckinClient';

// UI Components
import { PageHeader } from '@/app/components/ui/PageHeader';
import { Card, CardContent } from '@/app/components/ui/Card';
import { EmptyState } from '@/app/components/ui/EmptyState';
import { Button } from '@/app/components/ui/Button';
import { Modal, ModalHeader, ModalBody, ModalFooter } from '@/app/components/ui/Modal';
import { Input, Select } from '@/app/components/ui/Input';
import { useQuery, useQueryClient } from '@tanstack/react-query';

function StatSkeleton() {
  return (
    <div className="h-16 bg-surface-hover rounded w-full"></div>
  );
}

export default function DashboardClient() {
  const { context } = useDashboardContext();
  return hasWorkspacePermission(context, 'manage_schedule') || hasWorkspacePermission(context, 'manage_attendance')
    ? <ManagementDashboard />
    : <MyCheckinClient todayView />;
}

function ManagementDashboard() {
  const { context } = useDashboardContext();
  const organizationId = context?.organization?.id;
  const canManageSchedule = hasWorkspacePermission(context, 'manage_schedule');
  const canManageAttendance = hasWorkspacePermission(context, 'manage_attendance');
  
  const { stats, isLoading: statsLoading, error: statsError, isAdminOrOwner } = useDashboardStats(context);
  const supabase = createClient();
  const [overrideModalSession, setOverrideModalSession] = useState<ClassSession | null>(null);
  const { data: availableCoaches = [] } = useQuery({
    queryKey: ['activeCoaches', organizationId, 'substitutes'],
    queryFn: async () => {
      if (!organizationId) return [];
      const { data, error } = await supabase
        .from('coaches')
        .select('id, organization_members(profiles(name))')
        .eq('organization_id', organizationId)
        .eq('status', 'active');
      if (error) throw error;
      return (data || []).map((coach: any) => ({
        id: coach.id,
        name: coach.organization_members?.profiles?.name || 'Unknown'
      }));
    },
    enabled: !!organizationId && canManageSchedule && !!overrideModalSession,
  });

  // We format date as YYYY-MM-DD for the backend
  const todayObj = getBusinessDate();
  const dateStr = getBusinessDateString(); // YYYY-MM-DD format
  const displayDate = todayObj.toLocaleDateString('vi-VN', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

  const { sessions, isLoading: sessionsLoading, error: sessionsError, refetch } = useTodaySessions(organizationId, dateStr);
  const { data: hasRecurringSchedule } = useQuery({
    queryKey: ['schedules', organizationId, 'setup', dateStr],
    enabled: !!organizationId && isAdminOrOwner && !statsLoading && !statsError && stats.classCount > 0
      && !sessionsLoading && !sessionsError && sessions.length === 0,
    queryFn: async () => {
      const { data, error } = await supabase.from('schedules').select('id').eq('organization_id', organizationId)
        .eq('status', 'active').or(`effective_until.is.null,effective_until.gte.${dateStr}`).limit(1);
      if (error) throw error;
      return !!data?.length;
    },
  });
  const queryClient = useQueryClient();

  const [loading, setLoading] = useState(false);
  const [selectedNewCoachId, setSelectedNewCoachId] = useState('');
  const [substitutionReason, setSubstitutionReason] = useState('');

  const handleSuccess = () => Promise.all(['todaySessions', 'myAttendance', 'mySchedule', 'attendanceData'].map(key => (
    queryClient.invalidateQueries({ queryKey: [key, organizationId] })
  )));

  const handleCancelSession = async (session: ClassSession) => {
    const reason = window.prompt(`Lý do hủy ca ${session.className} lúc ${session.startTime}`)?.trim();
    if (reason) {
      setLoading(true);
      try {
        const res = await cancelSessionAction(session.classId, session.date, session.scheduleId, session.sessionId, reason);
        if (res.success) await handleSuccess();
        else alert(res.error || 'Lỗi khi hủy buổi học');
      } catch {
        alert('Chưa xác nhận được việc hủy ca. Vui lòng tải lại.');
      } finally {
        setLoading(false);
      }
    }
  };

  const handleOverrideCoach = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!overrideModalSession || !selectedNewCoachId || !substitutionReason.trim()) return;
    
    setLoading(true);
    try {
      const res = await overrideCoachAction(
        overrideModalSession.classId, overrideModalSession.date, selectedNewCoachId,
        overrideModalSession.scheduleId, overrideModalSession.sessionId, substitutionReason,
      );
      if (res.success) {
        setOverrideModalSession(null);
        await handleSuccess();
      } else {
        alert(res.error || 'Lỗi khi xếp HLV dạy thay');
      }
    } catch {
      alert('Chưa xác nhận được phân công. Vui lòng tải lại.');
    } finally {
      setLoading(false);
    }
  };

  const getStatusMeta = (status: string) => {
    switch (status) {
      case 'cancelled':
        return { label: 'Đã hủy', pillClass: dashboardStyles.statusDanger, cardClass: dashboardStyles.cardCancelled };
      case 'checked_in':
        return { label: 'Đã check-in', pillClass: dashboardStyles.statusSuccess, cardClass: dashboardStyles.cardActive };
      case 'approved':
        return { label: 'Đã duyệt', pillClass: dashboardStyles.statusPrimary, cardClass: dashboardStyles.cardActive };
      case 'paid':
        return { label: 'Đã thanh toán', pillClass: dashboardStyles.statusPrimary, cardClass: dashboardStyles.cardActive };
      case 'replaced':
        return { label: 'Đã đổi HLV', pillClass: dashboardStyles.statusWarning, cardClass: dashboardStyles.cardWarning };
      default:
        return { label: 'Chưa check-in', pillClass: dashboardStyles.statusNeutral, cardClass: '' };
    }
  };

  const needsSetup = isAdminOrOwner && !statsLoading && !statsError && !sessionsLoading && !sessionsError && sessions.length === 0;
  const setupSteps = [
    { label: 'Tạo cơ sở', done: stats.venueCount > 0, href: '/training' },
    { label: 'Tạo lớp đang hoạt động', done: stats.classCount > 0, href: stats.venueCount === 1 && stats.firstVenueId ? `/training/${stats.firstVenueId}` : '/training' },
    { label: 'Xếp lịch và phân công HLV', done: hasRecurringSchedule === true, href: '/schedule' },
  ];
  const nextSetupStep = needsSetup && (stats.venueCount === 0 || stats.classCount === 0 || hasRecurringSchedule === false)
    ? setupSteps.find(step => !step.done) : undefined;
  const pendingRequests = sessions.reduce((count, session) => count + session.coaches.filter(coach =>
    session.status !== 'cancelled' && coach.status !== 'replaced' && coach.approvalStatus === 'pending' && !!coach.requestReason).length, 0);

  return (
    <div className="flex-col gap-6">
      <PageHeader 
        title="Vận hành hôm nay"
        description={displayDate}
      />

      {nextSetupStep && (
        <Card>
          <CardContent className="flex-col gap-3">
            <h2 className={styles.sectionTitle}>Thiết lập ca dạy đầu tiên</h2>
            <ol className="flex-col gap-2">
              {setupSteps.map(step => <li key={step.label} className="text-secondary text-sm">{step.label}{step.done && ' · Đã xong'}</li>)}
            </ol>
            <Link href={nextSetupStep.href} className={styles.actionBtnPrimary}>{nextSetupStep.label}</Link>
          </CardContent>
        </Card>
      )}

      {canManageAttendance && pendingRequests > 0 && (
        <Link href="/coach-attendance" className={styles.actionBtnPrimary}>{pendingRequests} yêu cầu công cần xử lý</Link>
      )}

      <div className={styles.listContainer}>
        <div className={styles.sectionHeader}>
          <h3 className={styles.sectionTitle}>Lịch hôm nay</h3>
          <div className="flex items-center gap-2">
            {!sessionsLoading && !sessionsError && <span className={styles.sectionCount}>{sessions.length} buổi</span>}
            <Button variant="ghost" size="sm" onClick={() => refetch()} leftIcon={<span className="material-icons-round">refresh</span>}>Làm mới</Button>
          </div>
        </div>
          
          {sessionsLoading ? (
            <div className="animate-pulse space-y-4">
              <div className="h-20 bg-surface-hover rounded w-full"></div>
              <div className="h-20 bg-surface-hover rounded w-full"></div>
            </div>
          ) : sessionsError ? (
            <p role="alert" className="text-danger">Không tải được ca dạy. Vui lòng làm mới.</p>
          ) : sessions.length === 0 ? !nextSetupStep && (
            <EmptyState 
              title="Không có lịch dạy"
              description="Hiện không có lịch dạy nào trong ngày hôm nay."
              icon="event_busy"
              action={canManageSchedule ? <Link href="/schedule" className={styles.actionBtnSecondary}>Xem lịch tuần</Link> : undefined}
            />
          ) : (
            <div className={dashboardStyles.sessionList}>
              {sessions.map(s => {
                const durationStr = calculateDuration(s.startTime, s.endTime);
                const rawName = s.className || 'Lớp võ thuật';
                const displayName = rawName.toLowerCase().startsWith('lớp') ? rawName : `Lớp ${rawName}`;
                const venueId = s.venueId;
                const statusMeta = getStatusMeta(s.status);
                const startDisplay = s.startTime.slice(0, 5);
                const endDisplay = s.endTime.slice(0, 5);
                const isSubstitute = Boolean(s.originalCoachId && s.originalCoachId !== s.currentCoachId);

                return (
                  <div
                    key={s.sessionId ?? s.scheduleId}
                    className={`${dashboardStyles.sessionCard} ${statusMeta.cardClass}`}
                  >
                    {/* Left: Calm Time Column */}
                    <div className={dashboardStyles.timeCol}>
                      <span className={dashboardStyles.timeStart}>{startDisplay}</span>
                      <span className={dashboardStyles.timeDash} aria-hidden="true">–</span>
                      <span className={dashboardStyles.timeEnd}>{endDisplay}</span>
                      {durationStr && (
                        <span className={dashboardStyles.timeDuration}>{durationStr}</span>
                      )}
                    </div>

                    {/* Center: Hero Venue Name + Quiet Metadata Line */}
                    <div className={dashboardStyles.infoCol}>
                      <div className={dashboardStyles.titleRow}>
                        <h4 className={dashboardStyles.venueTitle}>{s.venueName || 'Trụ sở chính'}</h4>
                        <span className={`${dashboardStyles.statusPill} ${statusMeta.pillClass}`}>
                          <span className={dashboardStyles.statusDot} aria-hidden="true" />
                          <span>{statusMeta.label}</span>
                        </span>
                      </div>

                      <div className={dashboardStyles.metaRow}>
                        <span className={dashboardStyles.metaPrimary}>{displayName}</span>
                        <span className={dashboardStyles.metaSep} aria-hidden="true">·</span>
                        <span className={s.currentCoachName ? dashboardStyles.metaCoach : dashboardStyles.metaMuted}>
                          {s.currentCoachName ? `HLV ${s.currentCoachName}` : 'Chưa có HLV'}
                        </span>
                        {isSubstitute && (
                          <>
                            <span className={dashboardStyles.metaSep} aria-hidden="true">·</span>
                            <span className={dashboardStyles.metaSubstitute}>
                              <span className={`material-icons-round ${dashboardStyles.metaSubstituteIcon}`} aria-hidden="true">
                                swap_horiz
                              </span>
                              <span>Dạy thay {s.originalCoachName}</span>
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Right: Restrained Actions */}
                    <div className={dashboardStyles.actionsCol}>
                      {canManageAttendance && s.sessionId && s.status !== 'cancelled' && (
                        <Link
                          href={getAttendanceHref(s)}
                          className={dashboardStyles.btnPrimaryCta}
                        >
                          <span className={`material-icons-round ${dashboardStyles.btnIcon}`} aria-hidden="true">fact_check</span>
                          <span>Điểm danh</span>
                        </Link>
                      )}

                      {venueId && (
                        <Link
                          href={`/training/${venueId}/classes/${s.classId}`}
                          className={dashboardStyles.btnQuiet}
                        >
                          <span className={`material-icons-round ${dashboardStyles.btnIcon}`} aria-hidden="true">visibility</span>
                          <span>Xem lớp</span>
                        </Link>
                      )}

                      {canManageSchedule && s.status !== 'cancelled' && (
                        <>
                          <button
                            type="button"
                            className={dashboardStyles.btnQuiet}
                            disabled={loading || s.status === 'checked_in' || s.status === 'approved' || s.status === 'paid'}
                            onClick={() => { setOverrideModalSession(s); setSelectedNewCoachId(''); setSubstitutionReason(''); }}
                            title="Xếp HLV khác dạy thay"
                          >
                            <span className={`material-icons-round ${dashboardStyles.btnIcon}`} aria-hidden="true">swap_horiz</span>
                            <span>Đổi HLV</span>
                          </button>
                          <button
                            type="button"
                            className={dashboardStyles.btnQuietDanger}
                            disabled={loading}
                            onClick={() => handleCancelSession(s)}
                            title="Hủy buổi học này"
                          >
                            <span className={`material-icons-round ${dashboardStyles.btnIcon}`} aria-hidden="true">close</span>
                            <span>Hủy buổi</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
      </div>

      {isAdminOrOwner && (
        <div className={styles.overviewCard}>
          <div className={styles.overviewGrid}>
            {statsLoading ? (
              <><StatSkeleton /><StatSkeleton /><StatSkeleton /><StatSkeleton /></>
            ) : statsError ? (
              <p className="text-secondary">Không tải được số liệu tổng quan.</p>
            ) : ([
              { label: 'Huấn luyện viên', value: stats.coachCount, style: styles.kpiPrimary },
              { label: 'Lớp đang mở', value: stats.classCount, style: styles.kpiInfo },
              { label: 'Học viên', value: stats.studentCount, style: styles.kpiSuccess },
              { label: 'Cơ sở', value: stats.venueCount, style: styles.kpiWarning },
            ].map(item => (
                <div key={item.label} className={`${styles.kpiItem} ${item.style}`}>
                  <div className={styles.kpiLabel}>{item.label}</div>
                  <div className={styles.kpiValue}>{item.value}</div>
                </div>
            )))}
          </div>
        </div>
      )}

      {/* Override Coach Modal */}
      <Modal isOpen={!!overrideModalSession} onClose={loading ? () => {} : () => setOverrideModalSession(null)}>
        <ModalHeader title="Xếp HLV dạy thay" onClose={loading ? () => {} : () => setOverrideModalSession(null)} />
        <ModalBody>
          <form id="override-form" onSubmit={handleOverrideCoach} className="flex-col gap-4">
            <p className="text-sm text-secondary mb-4">
              Bạn đang xếp HLV dạy thay cho lớp <strong>{overrideModalSession?.className}</strong> (Giờ: {overrideModalSession?.startTime}).
            </p>
            <Select 
              label="Chọn HLV thay thế *"
              required
              value={selectedNewCoachId}
              onChange={e => setSelectedNewCoachId(e.target.value)}
              options={[
                { value: '', label: '-- Chọn HLV --' },
                ...availableCoaches.map((c: any) => ({ value: c.id, label: c.name }))
              ]}
            />
            <Input label="Lý do đổi HLV" required maxLength={500} value={substitutionReason}
              onChange={event => setSubstitutionReason(event.target.value)} />
          </form>
        </ModalBody>
        <ModalFooter>
          <Button type="button" variant="secondary" onClick={() => setOverrideModalSession(null)} disabled={loading}>Hủy</Button>
          <Button type="submit" form="override-form" isLoading={loading} variant="primary">Lưu thay đổi</Button>
        </ModalFooter>
      </Modal>

    </div>
  );
}
