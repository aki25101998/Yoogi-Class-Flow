'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { saveAttendanceAction } from './actions';
import { useAttendance, type AttendanceSessionInfo } from '@/hooks/useAttendance';
import { useDashboardContext } from '../DashboardProvider';
import { getBusinessDateString } from '@/utils/date';
import { findAttendanceSession, getAttendanceSessionKey } from '@/utils/attendance-navigation';
import { hasWorkspacePermission } from '@/utils/auth/workspace-permissions';
import dynamic from 'next/dynamic';
const ExportButton = dynamic(() => import('@/app/components/excel/ExportButton').then(mod => mod.ExportButton), { ssr: false });
import { AttendanceExportDef } from '@/services/excel/definitions/attendance.def';

// UI Components
import { PageHeader } from '@/app/components/ui/PageHeader';
import { Button } from '@/app/components/ui/Button';
import { Input, Select } from '@/app/components/ui/Input';
import { Card, CardContent } from '@/app/components/ui/Card';
import { EmptyState } from '@/app/components/ui/EmptyState';
import { Table, Thead, Tbody, Tr, Th, Td } from '@/app/components/ui/Table';
import styles from '@/app/styles/page-standard.module.css';

export default function AttendanceClient() {
  const searchParams = useSearchParams();
  const target = {
    sessionId: searchParams.get('sessionId'),
    scheduleId: searchParams.get('scheduleId'),
    classId: searchParams.get('classId'),
  };
  const date = searchParams.get('date');
  return <AttendanceForm key={searchParams.toString()} initialDate={date} target={target} />;
}

type AttendanceRecord = AttendanceSessionInfo['attendanceRecords'][number];

function AttendanceForm({ initialDate, target }: {
  initialDate: string | null;
  target: { sessionId: string | null; scheduleId: string | null; classId: string | null };
}) {
  const { context } = useDashboardContext();
  const organizationId = context?.organization?.id;
  const queryClient = useQueryClient();
  const canManageAttendance = hasWorkspacePermission(context, 'manage_attendance');
  const coachId = canManageAttendance ? undefined : context?.coach?.id;
  const [selectedDate, setSelectedDate] = useState(() => initialDate ?? getBusinessDateString());
  const [useLinkedTarget, setUseLinkedTarget] = useState(true);
  const [sessionKey, setSessionKey] = useState<string | null>(null);
  const { sessions, isLoading: isFetching, error: queryError, refetch } = useAttendance(
    canManageAttendance || coachId ? organizationId : undefined, selectedDate, coachId,
  );
  const [draft, setDraft] = useState<{ sessionKey: string; records: AttendanceRecord[] }>();
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);

  const selectedSession = sessionKey === null
    ? findAttendanceSession(sessions, useLinkedTarget ? target : {}, !!coachId)
    : sessions.find(session => getAttendanceSessionKey(session) === sessionKey);
  const hasExactTarget = useLinkedTarget && !!(target.sessionId || target.scheduleId) && sessionKey === null;
  const selectedKey = selectedSession ? getAttendanceSessionKey(selectedSession) : '';
  const existing = new Map(selectedSession?.attendanceRecords.map(record => [record.student_id, record]));
  const draftByStudent = new Map(draft?.sessionKey === selectedKey ? draft.records.map(record => [record.student_id, record]) : undefined);
  const attendanceRecords = selectedSession?.students.map(student => (
    draftByStudent.get(student.student_id) ?? existing.get(student.student_id)
    ?? { student_id: student.student_id, status: 'pending', note: '' }
  )) ?? [];
  const canEdit = selectedSession?.canEdit === true;
  const hasUnmarked = attendanceRecords.some(record => record.status === 'pending');

  function resetSelectionFeedback() {
    setDraft(undefined);
    setError('');
    setSuccess('');
  }

  function editRecords(records: AttendanceRecord[]) {
    setSessionKey(selectedKey);
    setDraft({ sessionKey: selectedKey, records });
    setSuccess('');
  }

  const handleStatusChange = (studentId: string, status: string) => {
    editRecords(attendanceRecords.map(r => r.student_id === studentId ? { ...r, status } : r));
  };

  const handleNoteChange = (studentId: string, note: string) => {
    editRecords(attendanceRecords.map(r => r.student_id === studentId ? { ...r, note } : r));
  };

  const handleMarkAllPresent = () => {
    editRecords(attendanceRecords.map(r => r.status === 'pending' ? { ...r, status: 'present' } : r));
  };

  const handleSave = async () => {
    setError('');
    setSuccess('');
    if (!selectedSession?.sessionId || !selectedDate || !canEdit || hasUnmarked) return;
    setLoading(true);
    try {
      const res = await saveAttendanceAction(selectedSession.sessionId, attendanceRecords);
      if (!res.success) {
        setError(res.error || 'Không lưu được điểm danh. Vui lòng thử lại.');
        return;
      }
      queryClient.setQueryData<AttendanceSessionInfo[]>(['attendanceData', organizationId, selectedDate, coachId], previous => (
        previous?.map(session => session.sessionId === selectedSession.sessionId ? { ...session, attendanceRecords } : session)
      ));
      setDraft(undefined);
      setSuccess('Đã lưu điểm danh.');
      void queryClient.invalidateQueries({ queryKey: ['attendanceData', organizationId, selectedDate] });
      void queryClient.invalidateQueries({ queryKey: ['todaySessions', organizationId] });
    } catch {
      setError('Kết nối bị gián đoạn. Hãy thử lưu lại để xác nhận điểm danh.');
    } finally {
      setLoading(false);
    }
  };

  const exportData = selectedSession ? attendanceRecords.map(r => {
    const student = selectedSession.students.find(s => s.student_id === r.student_id);
    return {
      studentName: student?.name || '',
      className: selectedSession.className,
      date: selectedDate,
      status: r.status,
      note: r.note
    };
  }) : [];

  return (
    <div className="flex-col gap-6">
      <PageHeader 
        title="Điểm danh học viên"
        description="Quản lý điểm danh hàng ngày của các lớp học"
        primaryAction={
          <ExportButton data={exportData} definition={AttendanceExportDef} disabled={!selectedSession || attendanceRecords.length === 0} />
        }
      />

      {isFetching ? (
        <Card className="animate-pulse">
          <CardContent className="h-20 bg-surface-hover rounded-md"></CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="flex flex-col sm:flex-row gap-4 items-end">
            <div className="flex-1 w-full">
              <Input 
                label="Ngày"
                type="date" 
                value={selectedDate} 
                disabled={loading}
                onChange={e => {
                  setSelectedDate(e.target.value);
                  setUseLinkedTarget(false);
                  setSessionKey(null);
                  resetSelectionFeedback();
                }}
              />
            </div>
            <div className="flex-1 w-full">
              <Select 
                label="Ca học"
                value={selectedKey}
                disabled={loading || !!queryError}
                onChange={e => {
                  setSessionKey(e.target.value);
                  resetSelectionFeedback();
                }}
                options={[
                  { value: '', label: '-- Chọn ca học --' },
                  ...sessions.map(s => ({
                    value: getAttendanceSessionKey(s),
                    label: [s.className, `${s.startTime.slice(0, 5)}–${s.endTime.slice(0, 5)}`, s.venueName, s.status === 'cancelled' && 'Đã hủy'].filter(Boolean).join(' · '),
                  }))
                ]}
              />
            </div>
          </CardContent>
        </Card>
      )}

      {error && <div role="alert" className="text-danger text-sm font-medium">{error}</div>}
      {success && <div role="status" className="text-success text-sm font-medium">{success}</div>}

      {queryError ? (
        <EmptyState title="Không tải được ca học" description="Hãy thử tải lại danh sách." action={<Button onClick={() => refetch()}>Thử lại</Button>} />
      ) : selectedSession ? (
        <div className={styles.listContainer}>
          <div className={styles.sectionHeader}>
            <div>
              <h3 className={styles.sectionTitle}>{selectedSession.className} · {selectedSession.startTime.slice(0, 5)}–{selectedSession.endTime.slice(0, 5)}</h3>
              <p className="text-secondary text-sm">{[selectedSession.venueName, `${selectedSession.students.length} học viên`].filter(Boolean).join(' · ')}</p>
            </div>
            <Button 
              variant="outline" 
              size="sm"
              onClick={handleMarkAllPresent}
              disabled={loading || !canEdit || !hasUnmarked}
              leftIcon={<span className="material-icons-round">done_all</span>}
            >
              Tất cả có mặt
            </Button>
          </div>
          <Card>
            <div className="overflow-x-auto">
            <Table>
              <Thead>
                <Tr>
                  <Th>Học viên</Th>
                  <Th>Trạng thái</Th>
                  <Th>Ghi chú</Th>
                </Tr>
              </Thead>
              <Tbody>
                {selectedSession.students.length === 0 ? (
                  <Tr>
                    <Td colSpan={3} className="text-center text-muted italic py-8">
                      Lớp chưa có học viên.
                    </Td>
                  </Tr>
                ) : (
                  selectedSession.students.map(student => {
                    const record = attendanceRecords.find(r => r.student_id === student.student_id);
                    if (!record) return null;
                    
                    return (
                      <Tr key={student.student_id}>
                        <Td className="font-medium text-main">{student.name}</Td>
                        <Td>
                          <Select 
                            value={record.status} 
                            disabled={loading || !canEdit}
                            onChange={(e) => handleStatusChange(student.student_id, e.target.value)}
                            options={[
                              { value: 'pending', label: 'Chưa điểm danh' },
                              { value: 'present', label: 'Có mặt' },
                              { value: 'absent', label: 'Vắng' },
                              { value: 'excused', label: 'Có phép' },
                              { value: 'late', label: 'Đi muộn' }
                            ]}
                          />
                        </Td>
                        <Td>
                          <Input 
                            type="text" 
                            placeholder="Ghi chú..." 
                            value={record.note} 
                            disabled={loading || !canEdit}
                            onChange={(e) => handleNoteChange(student.student_id, e.target.value)}
                          />
                        </Td>
                      </Tr>
                    )
                  })
                )}
              </Tbody>
            </Table>
          </div>
          <div className="p-4 bg-surface-hover border-t border-light flex justify-between items-center">
            {!canEdit && (
              <span className="text-sm text-warning font-medium flex items-center gap-1">
                <span className="material-icons-round text-warning text-base">info</span>
                {['cancelled', 'approved', 'paid', 'rejected'].includes(selectedSession.status) ? 'Ca này đã khóa điểm danh.' : 'Ghi giờ vào hoặc nhờ quản lý mở ca để điểm danh.'}
              </span>
            )}
            {canEdit && hasUnmarked && <p className="text-sm text-secondary">Chọn trạng thái từng học viên hoặc bấm “Tất cả có mặt”.</p>}
            <div className={canEdit ? "ml-auto" : ""}>
              <Button 
                onClick={handleSave} 
                disabled={!canEdit || hasUnmarked || selectedSession.students.length === 0 || loading}
                isLoading={loading}
                variant="primary"
                leftIcon={<span className="material-icons-round">save</span>}
              >
                Lưu Điểm Danh
              </Button>
            </div>
          </div>
        </Card>
        </div>
      ) : !isFetching && (
        <EmptyState 
          title={hasExactTarget ? 'Không tìm thấy ca đã chọn' : 'Chưa chọn ca học'}
          description={hasExactTarget ? 'Ca có thể đã đổi hoặc bạn chưa được phân công. Hãy kiểm tra ngày, lớp và giờ trước khi chọn lại.' : 'Chọn ngày và ca học để điểm danh.'}
          icon="event_available"
        />
      )}
    </div>
  );
}
