'use client';

import { useCallback, useState } from 'react';
import dynamic from 'next/dynamic';
import { NavigationLink as Link } from '@/app/components/ui/NavigationLink';
import { useQueryClient } from '@tanstack/react-query';
import { useDashboardContext } from '../../DashboardProvider';
import { useTrainingVenueDetails, useTrainingFormLookups } from '@/hooks/useTrainingManagement';
import { addClassAction, updateClassAction, deleteClassAction, addStudentAction, updateStudentAction, importStudentsBatchAction } from '../actions';
import { VenueStudentsImportDef } from '@/services/excel/definitions/students.def';
import ClassScheduleManager, { formatDayOfWeek, type DraftScheduleItem } from '@/app/(dashboard)/classes/components/ClassScheduleManager';
import { QuickEnrollModal } from '../components/QuickEnrollModal';

const ImportModal = dynamic(
  () => import('@/app/components/excel/ImportModal').then((mod) => mod.ImportModal),
  { ssr: false },
);

import { Button } from '@/app/components/ui/Button';
import { Input, Select } from '@/app/components/ui/Input';
import { Badge } from '@/app/components/ui/Badge';
import { Modal, ModalHeader, ModalBody, ModalFooter } from '@/app/components/ui/Modal';
import { Table, TableBody, TableCell, TableContainer, TableHead, TableHeader, TableRow } from '@/app/components/ui/Table';
import styles from './VenueDetails.module.css';

export default function VenueDetailsClient({ venueId }: { venueId: string }) {
  const { context } = useDashboardContext();
  const organizationId = context?.organization?.id;
  const currentUserRole = context?.membership?.role;
  const isAdminOrOwner = currentUserRole === 'admin' || currentUserRole === 'owner';

  const { venue, isVenueLoading, venueError } = useTrainingVenueDetails(organizationId, venueId);
  const { activeCoaches, activeBelts, activeClassesForVenue } = useTrainingFormLookups(organizationId, venueId);

  const queryClient = useQueryClient();

  // Class Modal State
  const [isClassModalOpen, setIsClassModalOpen] = useState(false);
  const [editingClassId, setEditingClassId] = useState<string | null>(null);
  const [classForm, setClassForm] = useState({ name: '', status: 'active', default_tuition_fee: 0 });
  const [draftSchedules, setDraftSchedules] = useState<DraftScheduleItem[]>([]);
  const [pendingDraft, setPendingDraft] = useState<{ days_of_week: number[]; start_time: string; end_time: string }>({
    days_of_week: [],
    start_time: '18:00',
    end_time: '19:30',
  });
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  // Student Modal State
  const [isStudentModalOpen, setIsStudentModalOpen] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showQuickEnroll, setShowQuickEnroll] = useState(false);
  const [enrollSuccessMsg, setEnrollSuccessMsg] = useState('');
  const [editingStudentId, setEditingStudentId] = useState<string | null>(null);
  const [studentForm, setStudentForm] = useState({ name: '', nickname: '', phone: '', parent_name: '', parent_phone: '', dob: '', current_belt_id: '', class_id: '' });

  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleDraftPendingChange = useCallback(
    (pending: { days_of_week: number[]; start_time: string; end_time: string }) => {
      setPendingDraft(pending);
    },
    [],
  );

  const resetForms = () => {
    setClassForm({ name: '', status: 'active', default_tuition_fee: 0 });
    setDraftSchedules([]);
    setPendingDraft({ days_of_week: [], start_time: '18:00', end_time: '19:30' });
    setStudentForm({ name: '', nickname: '', phone: '', parent_name: '', parent_phone: '', dob: '', current_belt_id: '', class_id: '' });
    setIsClassModalOpen(false);
    setIsDeleteConfirmOpen(false);
    setIsStudentModalOpen(false);
    setEditingClassId(null);
    setEditingStudentId(null);
    setError('');
    setDeleteError('');
  };

  const handleSuccess = () => {
    queryClient.invalidateQueries({ queryKey: ['training', organizationId] });
    queryClient.invalidateQueries({ queryKey: ['activeClasses', organizationId] });
    queryClient.invalidateQueries({ queryKey: ['classes', organizationId] });
    queryClient.invalidateQueries({ queryKey: ['schedules', organizationId] });
    queryClient.invalidateQueries({ queryKey: ['todaySessions', organizationId] });
    queryClient.invalidateQueries({ queryKey: ['dashboard-stats', organizationId] });
  };

  const handleClassDeleted = () => {
    const keys = [
      ['training', organizationId],
      ['activeClasses', organizationId],
      ['classes', organizationId],
      ['schedules', organizationId],
      ['venues', organizationId],
      ['students', organizationId],
      ['student_kpi_stats', organizationId],
      ['tuition', organizationId],
      ['dashboard-stats', organizationId],
    ];
    keys.forEach((queryKey) => {
      queryClient.invalidateQueries({ queryKey });
    });
  };

  const handleConfirmDeleteClass = async () => {
    if (!editingClassId || !isAdminOrOwner || deleting) return;
    setDeleteError('');
    setDeleting(true);
    try {
      const res = await deleteClassAction(editingClassId);
      if (res.success) {
        resetForms();
        handleClassDeleted();
      } else {
        setDeleteError(res.error || 'Lỗi khi xóa lớp học');
      }
    } catch (err: any) {
      setDeleteError(err?.message || 'Đã xảy ra lỗi không xác định.');
    } finally {
      setDeleting(false);
    }
  };

  // --- Class Submission ---
  const handleClassSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdminOrOwner) return;
    setError('');

    if (!classForm.name.trim()) {
      setError('Vui lòng nhập tên lớp học');
      return;
    }

    setLoading(true);

    try {
      const payload = {
        ...classForm,
        venue_id: venueId,
      };

      if (editingClassId) {
        const res = await updateClassAction(editingClassId, payload);
        if (res.success) {
          resetForms();
          handleSuccess();
        } else {
          setError(res.error || 'Lỗi khi cập nhật lớp');
        }
      } else {
        // Merge already-added draft shifts with any days currently selected in the open schedule picker.
        const mergedMap = new Map<string, { day_of_week: number; start_time: string; end_time: string }>();
        for (const item of draftSchedules) {
          mergedMap.set(`${item.day_of_week}|${item.start_time}|${item.end_time}`, {
            day_of_week: item.day_of_week,
            start_time: item.start_time,
            end_time: item.end_time,
          });
        }
        if (pendingDraft.days_of_week.length > 0) {
          if (pendingDraft.end_time <= pendingDraft.start_time) {
            setError('Giờ kết thúc phải sau giờ bắt đầu.');
            setLoading(false);
            return;
          }
          for (const day of pendingDraft.days_of_week) {
            mergedMap.set(`${day}|${pendingDraft.start_time}|${pendingDraft.end_time}`, {
              day_of_week: day,
              start_time: pendingDraft.start_time,
              end_time: pendingDraft.end_time,
            });
          }
        }
        const initial_schedules = [...mergedMap.values()];
        const res = await addClassAction({ ...payload, initial_schedules });
        if (res.success) {
          resetForms();
          handleSuccess();
        } else {
          setError(res.error || 'Lỗi khi thêm lớp');
        }
      }
    } catch (err: any) {
      setError(err.message || 'Đã xảy ra lỗi không xác định.');
    } finally {
      setLoading(false);
    }
  };

  const handleEditClass = (cls: any) => {
    setEditingClassId(cls.id);
    setClassForm({
      name: cls.name,
      status: cls.status || 'active',
      default_tuition_fee: Number(cls.default_tuition_fee) || 0
    });
    setIsClassModalOpen(true);
  };

  // --- Student Submission ---
  const handleStudentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!studentForm.name.trim()) {
      setError('Vui lòng nhập họ tên học viên');
      return;
    }
    if (!studentForm.dob) {
      setError('Vui lòng chọn ngày sinh');
      return;
    }

    setLoading(true);
    try {
      const payload = {
        ...studentForm,
        venue_id: venueId,
        current_belt_id: studentForm.current_belt_id || undefined,
        class_id: studentForm.class_id || undefined,
      };

      if (editingStudentId) {
        const res = await updateStudentAction(editingStudentId, payload, payload.class_id);
        if (res.success) {
          resetForms();
          handleSuccess();
        } else {
          setError(res.error || 'Lỗi khi cập nhật học viên');
        }
      } else {
        const res = await addStudentAction(payload);
        if (res.success) {
          resetForms();
          handleSuccess();
        } else {
          setError(res.error || 'Lỗi khi thêm học viên');
        }
      }
    } catch (err: any) {
      setError(err.message || 'Đã xảy ra lỗi không xác định.');
    } finally {
      setLoading(false);
    }
  };

  const handleEditStudent = (student: any) => {
    setEditingStudentId(student.id);
    setStudentForm({
      name: student.name || '',
      nickname: student.nickname || '',
      phone: student.phone || '',
      parent_name: student.parent_name || '',
      parent_phone: student.parent_phone || '',
      dob: student.dob || '',
      current_belt_id: student.organization_belts?.id || '',
      class_id: student.class_id || ''
    });
    setIsStudentModalOpen(true);
  };

  if (isVenueLoading) {
    return <div className="p-8 text-center text-secondary">Đang tải thông tin địa điểm...</div>;
  }

  if (venueError) {
    console.error('Lỗi khi tải thông tin địa điểm (venue query error):', venueError);
    return (
      <div className={styles.venuePage}>
        <Link href="/training" className={styles.backLink}>
          <span className={`material-icons-round ${styles.backLinkIcon}`}>arrow_back</span>
          Quay lại
        </Link>
        <div className={styles.pageHeader}>
          <div className={styles.pageHeaderInfo}>
            <h1>Lỗi tải dữ liệu</h1>
          </div>
        </div>
        <div className={styles.emptyCompact}>
          <span className={`material-icons-round ${styles.emptyIcon}`}>error</span>
          <div className={styles.emptyTitle}>Không thể tải dữ liệu địa điểm</div>
          <div className={styles.emptyDesc}>Vui lòng thử lại sau hoặc liên hệ hỗ trợ.</div>
        </div>
      </div>
    );
  }

  if (!venue) {
    return (
      <div className={styles.venuePage}>
        <Link href="/training" className={styles.backLink}>
          <span className={`material-icons-round ${styles.backLinkIcon}`}>arrow_back</span>
          Quay lại
        </Link>
        <div className={styles.pageHeader}>
          <div className={styles.pageHeaderInfo}>
            <h1>Không tìm thấy địa điểm</h1>
          </div>
        </div>
        <div className={styles.emptyCompact}>
          <span className={`material-icons-round ${styles.emptyIcon}`}>lock</span>
          <div className={styles.emptyTitle}>Bạn không có quyền truy cập địa điểm này</div>
          <div className={styles.emptyDesc}>Hoặc địa điểm không tồn tại trên hệ thống.</div>
        </div>
      </div>
    );
  }

  const classes = venue.classes || [];
  const editingClass = editingClassId ? classes.find((c: any) => c.id === editingClassId) : null;
  const editingClassActiveSchedulesCount = editingClass
    ? (editingClass.schedules || []).filter((s: any) => s.status === 'active').length
    : 0;
  const activeClassesCount = classes.filter((c: any) => c.status === 'active').length;
  const students = venue.students || [];
  const totalStudents = students.length;
  const activeVenueClasses = classes.filter((c: any) => c.status === 'active');
  const unenrolledCount = students.filter((s: any) => (s.status || 'active') === 'active' && !s.class_id).length;

  const assignedCoachesSet = new Set<string>();
  classes.forEach((c: any) => {
    (c.coaches || []).forEach((coach: any) => {
      if (coach.coach_id) assignedCoachesSet.add(coach.coach_id);
    });
  });
  const totalAssignedCoaches = assignedCoachesSet.size;

  if (venue.classesError) {
    console.error('Lỗi khi tải danh sách lớp học:', venue.classesError);
  }
  if (venue.studentsError) {
    console.error('Lỗi khi tải danh sách học viên:', venue.studentsError);
  }

  return (
    <div className={styles.venuePage}>
      {/* ═══════════════════════════════════════════════════════
          BACK LINK
          ═══════════════════════════════════════════════════════ */}
      <Link href="/training" className={styles.backLink}>
        <span className={`material-icons-round ${styles.backLinkIcon}`}>arrow_back</span>
        Quay lại danh sách
      </Link>

      {/* ═══════════════════════════════════════════════════════
          PAGE HEADER (compact, payroll-style)
          ═══════════════════════════════════════════════════════ */}
      <div className={styles.pageHeader}>
        <div className={styles.pageHeaderInfo}>
          <h1>{venue.name}</h1>
        </div>
        {isAdminOrOwner && (
          <div className={styles.pageHeaderActions}>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowImport(true)}
              leftIcon={<span className="material-icons-round" style={{ fontSize: 18 }}>upload_file</span>}
            >
              Nhập Excel
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsStudentModalOpen(true)}
              leftIcon={<span className="material-icons-round" style={{ fontSize: 18 }}>person_add</span>}
            >
              Thêm Học Viên
            </Button>
            <Button
              size="sm"
              onClick={() => setIsClassModalOpen(true)}
              leftIcon={<span className="material-icons-round" style={{ fontSize: 18 }}>add_circle</span>}
            >
              Tạo Lớp
            </Button>
          </div>
        )}
      </div>

      {/* ═══════════════════════════════════════════════════════
          OVERVIEW CARD — Athletic 4-KPI Grid
          ═══════════════════════════════════════════════════════ */}
      <div className={styles.overviewCard}>
        <div className={styles.overviewHeader}>
          <span className={styles.overviewTitle}>
            <span className="material-icons-round" style={{ fontSize: 18, color: 'var(--primary)' }}>dashboard</span>
            Tổng quan địa điểm
          </span>
          <Badge variant={venue.status === 'active' ? 'success' : 'default'}>
            {venue.status === 'active' ? 'Đang hoạt động' : 'Ngừng hoạt động'}
          </Badge>
        </div>
        <div className={styles.overviewGrid}>
          <div className={`${styles.kpiItem} ${styles.kpiPrimary}`}>
            <div className={styles.kpiLabel}>
              <span className={styles.kpiDot} />
              Lớp đang hoạt động
            </div>
            <div className={styles.kpiValue}>{activeClassesCount}</div>
            <div className={styles.kpiCaption}>Lớp đang mở giảng dạy</div>
            <span className={`material-icons-round ${styles.kpiWatermark}`}>bolt</span>
          </div>

          <div className={`${styles.kpiItem} ${styles.kpiInfo}`}>
            <div className={styles.kpiLabel}>
              <span className={styles.kpiDot} />
              Tổng lớp học
            </div>
            <div className={styles.kpiValue}>{classes.length}</div>
            <div className={styles.kpiCaption}>Tất cả lớp tại cơ sở</div>
            <span className={`material-icons-round ${styles.kpiWatermark}`}>school</span>
          </div>

          <div className={`${styles.kpiItem} ${styles.kpiSuccess}`}>
            <div className={styles.kpiLabel}>
              <span className={styles.kpiDot} />
              Tổng học viên
            </div>
            <div className={styles.kpiValue}>{totalStudents}</div>
            <div className={styles.kpiCaption}>Võ sinh đang theo học</div>
            <span className={`material-icons-round ${styles.kpiWatermark}`}>groups</span>
          </div>

          <div className={`${styles.kpiItem} ${styles.kpiWarning}`}>
            <div className={styles.kpiLabel}>
              <span className={styles.kpiDot} />
              Đội ngũ HLV
            </div>
            <div className={styles.kpiValue}>{totalAssignedCoaches}</div>
            <div className={styles.kpiCaption}>HLV phân công tại đây</div>
            <span className={`material-icons-round ${styles.kpiWatermark}`}>sports_martial_arts</span>
          </div>
        </div>
      </div>

      {/* ═══════════════════════════════════════════════════════
          CLASS LIST — Row-based compact layout
          ═══════════════════════════════════════════════════════ */}
      <div>
        <div className={styles.sectionHeader}>
          <span className={styles.sectionTitle}>Danh sách lớp học</span>
          <span className={styles.sectionCount}>{classes.length} lớp</span>
        </div>
        {venue.classesError ? (
          <div className={styles.errorBar}>
            <span className={`material-icons-round ${styles.errorBarIcon}`}>error_outline</span>
            <span>Không thể tải danh sách lớp học do lỗi dữ liệu.</span>
          </div>
        ) : classes.length === 0 ? (
          <div className={styles.emptyCompact}>
            <span className={`material-icons-round ${styles.emptyIcon}`}>event_seat</span>
            <div className={styles.emptyTitle}>Chưa có lớp học nào</div>
            <div className={styles.emptyDesc}>Bấm &apos;Tạo Lớp&apos; để thêm lớp học mới vào địa điểm này.</div>
          </div>
        ) : (
          <div className={styles.classGrid}>
            {classes.map((cls: any) => {
              const activeSchedules = (cls.schedules || []).filter((s: any) => s.status === 'active');
              const isNoSchedule = cls.status === 'active' && activeSchedules.length === 0;

              let scheduleStr = 'Chưa xếp lịch học';
              if (activeSchedules.length > 0) {
                const days = activeSchedules.map((s: any) => formatDayOfWeek(s.day_of_week)).filter(Boolean);
                const uniqueDays = Array.from(new Set(days));
                scheduleStr = uniqueDays.length > 0 ? uniqueDays.join(', ') : `${activeSchedules.length} buổi / tuần`;
              }

              return (
                <div key={cls.id} className={styles.classCard}>
                  {/* Top: Icon + Status Pill */}
                  <div className={styles.classCardTop}>
                    <div className={styles.classIconBadge}>
                      <span className="material-icons-round" style={{ fontSize: 18 }}>sports_martial_arts</span>
                    </div>
                    <span className={`${styles.classStatusBadge} ${cls.status === 'active'
                        ? (isNoSchedule ? styles.statusWarning : styles.statusActive)
                        : styles.statusInactive
                      }`}>
                      <span className={styles.classStatusDot} />
                      {cls.status === 'active' ? (isNoSchedule ? 'Thiếu lịch học' : 'Hoạt động') : 'Đã đóng'}
                    </span>
                  </div>

                  {/* Center: Name & Schedule */}
                  <div className={styles.classCardCenter}>
                    <Link href={`/training/${venueId}/classes/${cls.id}`} className={styles.classCardTitle} title={cls.name}>
                      {cls.name}
                    </Link>
                    <div className={styles.classScheduleSubtitle}>
                      <span className={`material-icons-round ${styles.classScheduleIcon}`}>schedule</span>
                      <span title={scheduleStr}>{scheduleStr}</span>
                    </div>
                  </div>

                  {/* Stats Panel: Coaches, Students & Optional Tuition */}
                  <div className={styles.classCardStats}>
                    <div className={styles.classStatsRow}>
                      <div className={styles.classStatChip}>
                        <span className={`material-icons-round ${styles.classStatIconPrimary}`}>co_present</span>
                        <span><strong>{cls.coaches ? cls.coaches.length : 0}</strong> HLV</span>
                      </div>
                      <div className={styles.classStatDivider} />
                      <div className={styles.classStatChip}>
                        <span className={`material-icons-round ${styles.classStatIconAccent}`}>groups</span>
                        <span><strong>{cls.studentsCount}</strong> học viên</span>
                      </div>
                    </div>
                    {Number(cls.default_tuition_fee) > 0 && (
                      <div className={styles.classTuitionRow} title="Học phí mặc định hàng tháng">
                        <span className={styles.classTuitionLabel}>
                          <span className={`material-icons-round ${styles.classStatIconSuccess}`}>payments</span>
                          Học phí
                        </span>
                        <span className={styles.classTuitionValue}>
                          {new Intl.NumberFormat('vi-VN').format(cls.default_tuition_fee)} đ/tháng
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Actions Footer */}
                  <div className={styles.classCardFooter}>
                    <Link href={`/training/${venueId}/classes/${cls.id}`} className={styles.btnClassDetails}>
                      <span>Xem lớp</span>
                      <span className={`material-icons-round ${styles.btnClassArrow}`}>arrow_forward</span>
                    </Link>
                    {isAdminOrOwner && (
                      <button
                        type="button"
                        className={styles.btnClassEdit}
                        onClick={() => handleEditClass(cls)}
                        title="Sửa lớp"
                      >
                        <span className="material-icons-round" style={{ fontSize: 16 }}>edit</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ═══════════════════════════════════════════════════════
          STUDENT TABLE — Kept intact, consistent section heading
          ═══════════════════════════════════════════════════════ */}
      <div>
        <div className={styles.sectionHeader}>
          <div className={styles.sectionHeaderLeft}>
            <span className={styles.sectionTitle}>Học viên tại địa điểm</span>
            <span className={styles.sectionCount}>{students.length} học viên</span>
          </div>
          {isAdminOrOwner && students.length > 0 && (
            <div className={styles.sectionHeaderRight}>
              <Button
                type="button"
                variant={unenrolledCount > 0 ? 'primary' : 'outline'}
                size="sm"
                disabled={activeVenueClasses.length === 0}
                title={activeVenueClasses.length === 0 ? 'Cần có ít nhất 1 lớp đang hoạt động để xếp lớp' : 'Chọn nhiều học viên để xếp nhanh vào lớp học'}
                onClick={() => {
                  setEnrollSuccessMsg('');
                  setShowQuickEnroll(true);
                }}
                leftIcon={<span className="material-icons-round" style={{ fontSize: 18 }}>group_add</span>}
              >
                {unenrolledCount > 0 ? `Xếp lớp nhanh (${unenrolledCount})` : 'Xếp lớp nhanh'}
              </Button>
            </div>
          )}
        </div>
        {enrollSuccessMsg && (
          <div className={styles.successBanner}>
            <span className={styles.successBannerText}>
              <span className="material-icons-round" style={{ fontSize: 18 }}>check_circle</span>
              <span>{enrollSuccessMsg}</span>
            </span>
            <button
              type="button"
              className={styles.successBannerClose}
              onClick={() => setEnrollSuccessMsg('')}
              aria-label="Đóng thông báo"
            >
              <span className="material-icons-round" style={{ fontSize: 18 }}>close</span>
            </button>
          </div>
        )}
        {venue.studentsError ? (
          <div className={styles.errorBar}>
            <span className={`material-icons-round ${styles.errorBarIcon}`}>error_outline</span>
            <span>Không thể tải danh sách học viên do lỗi dữ liệu.</span>
          </div>
        ) : students.length === 0 ? (
          <div className={styles.emptyCompact}>
            <span className={`material-icons-round ${styles.emptyIcon}`}>people</span>
            <div className={styles.emptyTitle}>Chưa có học viên nào tại địa điểm này</div>
            <div className={styles.emptyDesc}>Bấm &apos;Thêm Học Viên&apos; hoặc nhập hàng loạt từ file Excel.</div>
            {isAdminOrOwner && (
              <div style={{ marginTop: 14 }}>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowImport(true)}
                  leftIcon={<span className="material-icons-round" style={{ fontSize: 18 }}>upload_file</span>}
                >
                  Nhập nhanh từ Excel
                </Button>
              </div>
            )}
          </div>
        ) : (
          <TableContainer>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Tên học viên</TableHead>
                  <TableHead>Ngày sinh</TableHead>
                  <TableHead>SĐT / Phụ huynh</TableHead>
                  <TableHead>Lớp</TableHead>
                  <TableHead>Cấp đai</TableHead>
                  <TableHead>Trạng thái</TableHead>
                  {isAdminOrOwner && <TableHead className="w-20"></TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {students.map((student: any) => (
                  <TableRow key={student.id}>
                    <TableCell className="font-medium text-main">
                      {student.name}
                      {student.nickname ? <span className="text-sm text-secondary"> ({student.nickname})</span> : null}
                    </TableCell>
                    <TableCell>{new Date(student.dob).toLocaleDateString('vi-VN')}</TableCell>
                    <TableCell>
                      <div className="flex flex-col">
                        {student.phone && <span>{student.phone}</span>}
                        {student.parent_phone && <span className="text-sm text-secondary">PH: {student.parent_phone}</span>}
                        {!student.phone && !student.parent_phone && <span className="text-secondary italic">Chưa cập nhật</span>}
                      </div>
                    </TableCell>
                    <TableCell>{student.class_name || <span className="text-secondary italic">Chưa xếp lớp</span>}</TableCell>
                    <TableCell>
                      {student.organization_belts ? (
                        <Badge variant="info">{student.organization_belts.name}</Badge>
                      ) : (
                        <span className="text-secondary italic">Chưa có</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant={student.status === 'active' ? 'success' : 'default'}>
                        {student.status === 'active' ? 'Hoạt động' : 'Ngừng hoạt động'}
                      </Badge>
                    </TableCell>
                    {isAdminOrOwner && (
                      <TableCell>
                        <div className="flex justify-end">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleEditStudent(student)}
                            title="Sửa học viên"
                          >
                            <span className="material-icons-round text-secondary hover:text-primary">edit</span>
                          </Button>
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </div>

      {/* Class Modal */}
      <Modal isOpen={isClassModalOpen} onClose={loading || deleting ? () => { } : resetForms}>
        <ModalHeader title={editingClassId ? 'Sửa thông tin lớp' : 'Tạo lớp học mới'} onClose={loading || deleting ? () => { } : resetForms} />
        <ModalBody>
          {error && (
            <div className="bg-danger-bg border border-danger text-danger px-4 py-3 rounded-md text-sm mb-5 flex items-center gap-2">
              <span className="material-icons-round text-lg">error_outline</span>
              <span>{error}</span>
            </div>
          )}
          <form id="class-form" onSubmit={handleClassSubmit} style={{ display: 'grid', gap: '16px' }}>
            <Input
              label="Tên lớp học *"
              required
              value={classForm.name}
              onChange={e => setClassForm({ ...classForm, name: e.target.value })}
            />

            <Input
              label="Học phí mặc định (VNĐ/tháng)"
              type="number"
              min={0}
              step={10000}
              placeholder="Ví dụ: 500000"
              value={classForm.default_tuition_fee || ''}
              onChange={e => setClassForm({ ...classForm, default_tuition_fee: Number(e.target.value) || 0 })}
              helperText="Tự động áp dụng khi tạo học phí hàng loạt cho lớp này"
            />

            <Select
              label="Trạng thái"
              value={classForm.status}
              onChange={e => setClassForm({ ...classForm, status: e.target.value })}
              options={[
                { value: 'active', label: 'Hoạt động' },
                { value: 'inactive', label: 'Ngừng hoạt động' }
              ]}
            />
          </form>

          {/* LỊCH HỌC SECTION */}
          {editingClassId ? (
            <ClassScheduleManager
              key={editingClassId}
              classId={editingClassId}
              schedules={editingClass?.schedules || []}
              onSuccess={handleSuccess}
            />
          ) : (
            <ClassScheduleManager
              key="new-class-schedule"
              draftMode
              schedules={draftSchedules}
              onSuccess={() => { }}
              onDraftAdd={(items) => {
                setDraftSchedules(prev => {
                  const next = [...prev];
                  for (const item of items) {
                    const dup = next.some(
                      x => x.day_of_week === item.day_of_week
                        && x.start_time === item.start_time
                        && x.end_time === item.end_time,
                    );
                    if (!dup) next.push(item);
                  }
                  return next;
                });
              }}
              onDraftUpdate={(updated) => {
                setDraftSchedules(prev => prev.map(item => (item.id === updated.id ? updated : item)));
              }}
              onDraftDelete={(id) => {
                setDraftSchedules(prev => prev.filter(item => item.id !== id));
              }}
              onDraftPendingChange={handleDraftPendingChange}
            />
          )}
        </ModalBody>
        <ModalFooter>
          <div className={styles.modalFooterSplit}>
            {editingClassId && isAdminOrOwner ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className={styles.btnDeleteClass}
                onClick={() => {
                  setDeleteError('');
                  setIsDeleteConfirmOpen(true);
                }}
                disabled={loading || deleting}
                leftIcon={<span className="material-icons-round" style={{ fontSize: 18 }}>delete_outline</span>}
              >
                Xóa lớp
              </Button>
            ) : (
              <span />
            )}
            <div className={styles.modalFooterActions}>
              <Button type="button" variant="secondary" onClick={resetForms} disabled={loading || deleting}>Hủy</Button>
              <Button type="submit" form="class-form" isLoading={loading} disabled={deleting} variant="primary">Lưu</Button>
            </div>
          </div>
        </ModalFooter>
      </Modal>

      {/* Delete Class Confirmation Modal */}
      <Modal
        isOpen={isDeleteConfirmOpen && Boolean(editingClass)}
        maxWidth="460px"
        onClose={deleting ? () => { } : () => { setIsDeleteConfirmOpen(false); setDeleteError(''); }}
      >
        <ModalHeader
          title="Xác nhận xóa lớp học"
          onClose={deleting ? () => { } : () => { setIsDeleteConfirmOpen(false); setDeleteError(''); }}
        />
        <ModalBody>
          {deleteError && (
            <div className={styles.deleteErrorBanner}>
              <span className="material-icons-round" style={{ fontSize: 18 }}>error_outline</span>
              <span>{deleteError}</span>
            </div>
          )}
          <div className={styles.deleteConfirmContent}>
            <p className={styles.deleteConfirmLead}>
              Bạn có chắc chắn muốn xóa lớp <strong>{editingClass?.name}</strong> không?
            </p>
            <div className={styles.deleteImpactGrid}>
              <div className={styles.deleteImpactItem}>
                <span className={styles.deleteImpactValue}>{editingClass?.studentsCount ?? 0}</span>
                <span className={styles.deleteImpactLabel}>Học viên</span>
              </div>
              <div className={styles.deleteImpactItem}>
                <span className={styles.deleteImpactValue}>{editingClassActiveSchedulesCount}</span>
                <span className={styles.deleteImpactLabel}>Lịch học</span>
              </div>
              <div className={styles.deleteImpactItem}>
                <span className={styles.deleteImpactValue}>{editingClass?.coaches?.length ?? 0}</span>
                <span className={styles.deleteImpactLabel}>HLV</span>
              </div>
            </div>
            <div className={styles.deleteWarningBox}>
              <span className="material-icons-round" style={{ fontSize: 18, flexShrink: 0 }}>warning_amber</span>
              <span>
                Hành động này không thể hoàn tác. Lịch học định kỳ, danh sách ghi danh học viên, phân công HLV và phiếu học phí liên quan sẽ bị xóa. Lịch sử các buổi học đã diễn ra vẫn được giữ lại.
              </span>
            </div>
          </div>
        </ModalBody>
        <ModalFooter>
          <Button
            type="button"
            variant="secondary"
            onClick={() => { setIsDeleteConfirmOpen(false); setDeleteError(''); }}
            disabled={deleting}
          >
            Hủy
          </Button>
          <Button
            type="button"
            variant="danger"
            isLoading={deleting}
            onClick={handleConfirmDeleteClass}
            leftIcon={<span className="material-icons-round" style={{ fontSize: 18 }}>delete_forever</span>}
          >
            Xóa vĩnh viễn
          </Button>
        </ModalFooter>
      </Modal>

      {/* Student Modal */}
      <Modal isOpen={isStudentModalOpen} onClose={loading ? () => { } : resetForms}>
        <ModalHeader title={editingStudentId ? 'Sửa học viên' : 'Thêm học viên mới'} onClose={loading ? () => { } : resetForms} />
        <ModalBody>
          {error && (
            <div className="bg-danger-bg border border-danger text-danger px-4 py-3 rounded-md text-sm mb-5 flex items-center gap-2">
              <span className="material-icons-round text-lg">error_outline</span>
              <span>{error}</span>
            </div>
          )}
          <form id="student-form" onSubmit={handleStudentSubmit} style={{ display: 'grid', gap: '16px' }}>
            <Input
              label="Tên học viên *"
              required
              value={studentForm.name}
              onChange={e => setStudentForm({ ...studentForm, name: e.target.value })}
            />
            <Input
              label="Nickname"
              placeholder="Tên gọi ở nhà / biệt danh (tùy chọn)"
              value={studentForm.nickname}
              onChange={e => setStudentForm({ ...studentForm, nickname: e.target.value })}
            />
            <Input
              label="Ngày sinh *"
              type="date"
              required
              value={studentForm.dob}
              onChange={e => setStudentForm({ ...studentForm, dob: e.target.value })}
            />
            <Input
              label="Số điện thoại"
              value={studentForm.phone}
              onChange={e => setStudentForm({ ...studentForm, phone: e.target.value })}
            />
            <Input
              label="Tên phụ huynh"
              value={studentForm.parent_name}
              onChange={e => setStudentForm({ ...studentForm, parent_name: e.target.value })}
            />
            <Input
              label="SĐT phụ huynh"
              value={studentForm.parent_phone}
              onChange={e => setStudentForm({ ...studentForm, parent_phone: e.target.value })}
            />

            <Select
              label="Đai hiện tại"
              value={studentForm.current_belt_id}
              onChange={e => setStudentForm({ ...studentForm, current_belt_id: e.target.value })}
              options={[
                { value: '', label: '-- Chọn đai --' },
                ...activeBelts.map((b: any) => ({ value: b.id, label: b.name }))
              ]}
            />

            <Select
              label="Xếp vào lớp học"
              value={studentForm.class_id}
              onChange={e => setStudentForm({ ...studentForm, class_id: e.target.value })}
              options={[
                { value: '', label: '-- Chỉ ghi danh, chưa xếp lớp --' },
                ...activeClassesForVenue.map((c: any) => ({ value: c.id, label: c.name }))
              ]}
            />
          </form>
        </ModalBody>
        <ModalFooter>
          <Button type="button" variant="secondary" onClick={resetForms} disabled={loading}>Hủy</Button>
          <Button type="submit" form="student-form" isLoading={loading} variant="primary">Lưu</Button>
        </ModalFooter>
      </Modal>

      {showQuickEnroll && (
        <QuickEnrollModal
          isOpen={showQuickEnroll}
          onClose={() => setShowQuickEnroll(false)}
          classes={activeVenueClasses.map((c: any) => ({ id: c.id, name: c.name }))}
          students={students}
          onSuccess={({ count, className }) => {
            setShowQuickEnroll(false);
            setEnrollSuccessMsg(`Đã xếp ${count} học viên vào lớp ${className}.`);
            handleSuccess();
            queryClient.invalidateQueries({ queryKey: ['students', organizationId] });
            queryClient.invalidateQueries({ queryKey: ['student_kpi_stats', organizationId] });
            queryClient.invalidateQueries({ queryKey: ['venues', organizationId] });
          }}
        />
      )}

      {showImport && (
        <ImportModal
          isOpen={showImport}
          onClose={() => setShowImport(false)}
          definition={VenueStudentsImportDef}
          existingRecords={students}
          onImport={async (validRows) => {
            const rowsWithVenue = validRows.map((row) => ({ ...row, venue_name: venue.name }));
            const result = await importStudentsBatchAction(rowsWithVenue);
            if (result.success) {
              handleSuccess();
              queryClient.invalidateQueries({ queryKey: ['students', organizationId] });
              queryClient.invalidateQueries({ queryKey: ['student_kpi_stats', organizationId] });
              queryClient.invalidateQueries({ queryKey: ['venues', organizationId] });
            }
            return result;
          }}
        />
      )}
    </div>
  );
}
