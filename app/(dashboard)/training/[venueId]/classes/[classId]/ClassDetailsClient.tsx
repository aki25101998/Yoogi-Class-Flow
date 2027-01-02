'use client';

import { useState } from 'react';
import { NavigationLink as Link } from '@/app/components/ui/NavigationLink';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { useDashboardContext } from '../../../../DashboardProvider';
import { useTrainingClassDetails, useTrainingVenueDetails, useTrainingFormLookups } from '@/hooks/useTrainingManagement';
import { addStudentAction, updateStudentAction, unenrollStudentAction, importStudentsBatchAction } from '../../../actions';
import { QuickEnrollModal } from '../../../components/QuickEnrollModal';
import { assignCoachAction, removeCoachAction, changeCoachRoleAction } from '../../../../classes/actions';
import dynamic from 'next/dynamic';

const ImportModal = dynamic(() => import('@/app/components/excel/ImportModal').then(mod => mod.ImportModal), { ssr: false });
const ExportButton = dynamic(() => import('@/app/components/excel/ExportButton').then(mod => mod.ExportButton), { ssr: false });
import { StudentsImportDef, StudentsExportDef } from '@/services/excel/definitions/students.def';

import { PageHeader } from '@/app/components/ui/PageHeader';
import { Button } from '@/app/components/ui/Button';
import { Input, Select } from '@/app/components/ui/Input';
import { Card, CardContent } from '@/app/components/ui/Card';
import { EmptyState } from '@/app/components/ui/EmptyState';
import { Badge } from '@/app/components/ui/Badge';
import { Modal, ModalHeader, ModalBody, ModalFooter } from '@/app/components/ui/Modal';
import { Table, Thead, Tbody, Tr, Th, Td } from '@/app/components/ui/Table';
import styles from '@/app/styles/page-standard.module.css';

export default function ClassDetailsClient({ venueId, classId }: { venueId: string; classId: string }) {
  const router = useRouter();
  const { context } = useDashboardContext();
  const organizationId = context?.organization?.id;
  const currentUserRole = context?.membership?.role;
  const isAdminOrOwner = currentUserRole === 'admin' || currentUserRole === 'owner';

  const { classDetails, isClassLoading } = useTrainingClassDetails(organizationId, venueId, classId);
  const { venue: venueDetails } = useTrainingVenueDetails(organizationId, venueId);
  const { activeBelts, activeClassesForVenue, activeCoaches } = useTrainingFormLookups(organizationId, venueId);
  
  const queryClient = useQueryClient();

  const [isStudentModalOpen, setIsStudentModalOpen] = useState(false);
  const [editingStudentId, setEditingStudentId] = useState<string | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [showQuickEnroll, setShowQuickEnroll] = useState(false);
  const [enrollSuccessMsg, setEnrollSuccessMsg] = useState('');
  const [studentForm, setStudentForm] = useState({ name: '', phone: '', parent_name: '', parent_phone: '', dob: '', current_belt_id: '', class_id: classId });

  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  
  const [isCoachModalOpen, setIsCoachModalOpen] = useState(false);
  const [coachForm, setCoachForm] = useState<{coach_id: string, role: 'HEAD_COACH' | 'ASSISTANT_COACH'}>({ coach_id: '', role: 'ASSISTANT_COACH' });

  const resetForms = () => {
    setStudentForm({ name: '', phone: '', parent_name: '', parent_phone: '', dob: '', current_belt_id: '', class_id: classId });
    setIsStudentModalOpen(false);
    setEditingStudentId(null);
    setError('');
  };

  const handleSuccess = () => {
    queryClient.invalidateQueries({ queryKey: ['training', organizationId] });
  };

  const handleCoachSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!coachForm.coach_id) return setError('Vui lòng chọn HLV');
    setLoading(true);
    const res = await assignCoachAction(classId, coachForm.coach_id, coachForm.role);
    setLoading(false);
    if (res.success) {
      setIsCoachModalOpen(false);
      setCoachForm({ coach_id: '', role: 'ASSISTANT_COACH' });
      handleSuccess();
    } else {
      setError(res.error || 'Lỗi khi phân công HLV');
    }
  };

  const handleRemoveCoach = async (coachId: string) => {
    if (confirm('Bạn có chắc muốn gỡ HLV này khỏi lớp?')) {
      setLoading(true);
      const res = await removeCoachAction(classId, coachId);
      setLoading(false);
      if (res.success) handleSuccess();
      else alert(res.error || 'Lỗi khi gỡ HLV');
    }
  };

  const handleChangeCoachRole = async (coachId: string, newRole: 'HEAD_COACH' | 'ASSISTANT_COACH') => {
    if (newRole === 'HEAD_COACH') {
      const existingHead = classDetails?.coaches?.find((c: any) => c.role === 'HEAD_COACH');
      if (existingHead && confirm(`Lớp hiện đã có HLV trưởng là ${existingHead.name}. Bạn có muốn chuyển vai trò HLV trưởng sang HLV này không? HLV trưởng cũ sẽ thành HLV phụ.`)) {
        // Proceed with swap
      } else if (existingHead) {
        return; // Cancelled
      }
    }
    setLoading(true);
    const res = await changeCoachRoleAction(classId, coachId, newRole);
    setLoading(false);
    if (res.success) handleSuccess();
    else alert(res.error || 'Lỗi khi đổi vai trò');
  };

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
    
    if (editingStudentId) {
      const payload = {
        name: studentForm.name,
        phone: studentForm.phone,
        parent_name: studentForm.parent_name,
        parent_phone: studentForm.parent_phone,
        dob: studentForm.dob,
        current_belt_id: studentForm.current_belt_id || null,
        venue_id: venueId,
      };
      const res = await updateStudentAction(editingStudentId, payload, studentForm.class_id);
      setLoading(false);
      
      if (res.success) {
        resetForms();
        handleSuccess();
      } else {
        setError(res.error || 'Lỗi khi cập nhật học viên');
      }
    } else {
      const payload = {
        ...studentForm,
        venue_id: venueId,
        current_belt_id: studentForm.current_belt_id || undefined,
        class_id: studentForm.class_id || undefined,
      };

      const res = await addStudentAction(payload);
      setLoading(false);
      
      if (res.success) {
        resetForms();
        handleSuccess();
      } else {
        setError(res.error || 'Lỗi khi thêm học viên');
      }
    }
  };

  const handleEditStudent = (student: any) => {
    setEditingStudentId(student.id);
    setStudentForm({
      name: student.name,
      phone: student.phone || '',
      parent_name: student.parent_name || '',
      parent_phone: student.parent_phone || '',
      dob: student.dob || '',
      current_belt_id: student.organization_belts?.id || '',
      class_id: classId,
    });
    setIsStudentModalOpen(true);
  };

  const handleRemoveStudent = async (student: any) => {
    if (confirm(`Bạn có chắc muốn loại học viên ${student.name} khỏi lớp này?`)) {
      setLoading(true);
      const res = await unenrollStudentAction(student.id, classId);
      setLoading(false);
      if (res.success) {
        handleSuccess();
      } else {
        alert(res.error || 'Lỗi khi xóa học viên khỏi lớp');
      }
    }
  };

  if (isClassLoading) {
    return <div className="p-8 text-center text-secondary">Đang tải thông tin lớp học...</div>;
  }

  if (!classDetails) {
    return (
      <div className="flex-col gap-6">
        <div className="mb-2">
          <Link href={`/training/${venueId}`} className="text-secondary hover:text-primary flex items-center gap-1 text-sm font-medium">
            <span className="material-icons-round text-sm">arrow_back</span>
            Quay lại
          </Link>
        </div>
        <PageHeader title="Không tìm thấy lớp học" />
        <EmptyState title="Lỗi" description="Lớp học không tồn tại hoặc bạn không có quyền truy cập." icon="error" />
      </div>
    );
  }

  const activeStudents = classDetails.students?.filter((s: any) => s.class_student_status === 'active') || [];

  return (
    <div className="flex-col gap-6">
      <div className="mb-2">
        <Link href={`/training/${venueId}`} className="text-secondary hover:text-primary flex items-center gap-1 text-sm font-medium">
          <span className="material-icons-round text-sm">arrow_back</span>
          Quay lại địa điểm
        </Link>
      </div>
      <PageHeader 
        title={`Lớp: ${classDetails.name}`} 
        description={`${classDetails.venues?.name || 'Chi nhánh'} | Sĩ số: ${activeStudents.length} học viên`}
        primaryAction={isAdminOrOwner ? (
          <div className="flex gap-2">
            <ExportButton data={activeStudents} definition={StudentsExportDef} />
            <Button 
              variant="outline" 
              onClick={() => setShowImport(true)}
              leftIcon={<span className="material-icons-round">upload_file</span>}
            >
              Import Excel
            </Button>
            <Button 
              onClick={() => setIsStudentModalOpen(true)}
              leftIcon={<span className="material-icons-round">person_add</span>}
            >
              Thêm Học Viên
            </Button>
          </div>
        ) : (
          <ExportButton data={activeStudents} definition={StudentsExportDef} />
        )}
      />

      {showQuickEnroll && (
        <QuickEnrollModal
          isOpen={showQuickEnroll}
          onClose={() => setShowQuickEnroll(false)}
          classes={activeClassesForVenue.map((c: any) => ({ id: c.id, name: c.name }))}
          students={venueDetails?.students || []}
          lockedClassId={classId}
          lockedClassName={classDetails.name}
          onSuccess={({ count, className }) => {
            setShowQuickEnroll(false);
            setEnrollSuccessMsg(`Đã thêm ${count} học viên vào lớp ${className}.`);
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
          definition={StudentsImportDef}
          existingRecords={activeStudents}
          onImport={importStudentsBatchAction}
        />
      )}

      {/* COACHES SECTION */}
      <div className={styles.listContainer}>
        <div className={styles.sectionHeader}>
          <div className="flex items-center gap-3">
            <h3 className={styles.sectionTitle}>Đội ngũ HLV</h3>
            <span className={styles.sectionCount}>{classDetails.coaches?.length || 0} HLV</span>
          </div>
          {isAdminOrOwner && (
            <Button variant="outline" size="sm" onClick={() => { setError(''); setIsCoachModalOpen(true); }}>
              + Thêm HLV
            </Button>
          )}
        </div>
        <Card>
          <div className="overflow-x-auto">
            <Table>
              <Thead>
                <Tr>
                  <Th>HLV</Th>
                  <Th>Vai trò</Th>
                  <Th>Trạng thái</Th>
                  {isAdminOrOwner && <Th className="text-right">Hành động</Th>}
                </Tr>
              </Thead>
              <Tbody>
                {(!classDetails.coaches || classDetails.coaches.length === 0) ? (
                  <Tr>
                    <Td colSpan={isAdminOrOwner ? 4 : 3} className="text-center py-8">
                      <div className="flex flex-col items-center gap-3">
                        <span className="text-secondary text-sm">Chưa có HLV phụ trách lớp này.</span>
                        {isAdminOrOwner && (
                          <Button variant="outline" size="sm" onClick={() => { setError(''); setIsCoachModalOpen(true); }}>
                            + Thêm HLV
                          </Button>
                        )}
                      </div>
                    </Td>
                  </Tr>
                ) : (
                  classDetails.coaches.map((coach: any) => (
                    <Tr key={coach.coach_id}>
                      <Td>
                        <div className="font-semibold text-main">{coach.name}</div>
                      </Td>
                      <Td>
                        <Badge variant={coach.role === 'HEAD_COACH' ? 'primary' : 'default'}>
                          {coach.role === 'HEAD_COACH' ? 'HLV Trưởng' : 'HLV Phụ'}
                        </Badge>
                      </Td>
                      <Td>
                        <Badge variant="success">Hoạt động</Badge>
                      </Td>
                      {isAdminOrOwner && (
                        <Td className="text-right">
                          <div className="flex justify-end gap-2">
                            <Button 
                              variant="ghost"
                              size="sm"
                              onClick={() => handleChangeCoachRole(coach.coach_id, coach.role === 'HEAD_COACH' ? 'ASSISTANT_COACH' : 'HEAD_COACH')}
                              title={coach.role === 'HEAD_COACH' ? 'Đổi thành HLV phụ' : 'Đặt làm HLV trưởng'}
                              leftIcon={<span className="material-icons-round text-[18px]">swap_horiz</span>}
                            >
                              Đổi vai trò
                            </Button>
                            <Button 
                              variant="ghost"
                              size="sm"
                              className="text-danger hover:bg-danger-bg"
                              onClick={() => handleRemoveCoach(coach.coach_id)}
                              title="Gỡ khỏi lớp"
                              disabled={loading}
                              leftIcon={<span className="material-icons-round text-[18px]">person_remove</span>}
                            >
                              Gỡ
                            </Button>
                          </div>
                        </Td>
                      )}
                    </Tr>
                  ))
                )}
              </Tbody>
            </Table>
          </div>
        </Card>
      </div>

      <div className={styles.listContainer}>
        <div className={styles.sectionHeader}>
          <div className="flex items-center gap-3">
            <h3 className={styles.sectionTitle}>Danh sách học viên</h3>
            <span className={styles.sectionCount}>{activeStudents.length} học viên</span>
          </div>
          {isAdminOrOwner && (venueDetails?.students?.length || 0) > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setEnrollSuccessMsg('');
                setShowQuickEnroll(true);
              }}
              leftIcon={<span className="material-icons-round" style={{ fontSize: 18 }}>group_add</span>}
            >
              Thêm nhanh từ cơ sở
            </Button>
          )}
        </div>
        {enrollSuccessMsg && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              padding: '10px 14px',
              marginBottom: 12,
              borderRadius: 12,
              background: 'color-mix(in srgb, var(--success) 10%, var(--surface))',
              border: '1px solid color-mix(in srgb, var(--success) 30%, transparent)',
              color: 'var(--success-text, var(--success))',
              fontSize: '0.875rem',
              fontWeight: 500,
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <span className="material-icons-round" style={{ fontSize: 18 }}>check_circle</span>
              {enrollSuccessMsg}
            </span>
            <button
              type="button"
              onClick={() => setEnrollSuccessMsg('')}
              style={{ border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', padding: 2 }}
              aria-label="Đóng thông báo"
            >
              <span className="material-icons-round" style={{ fontSize: 18 }}>close</span>
            </button>
          </div>
        )}
        <Card>
          <div className="overflow-x-auto">
            <Table>
              <Thead>
                <Tr>
                  <Th>Tên học viên</Th>
                  <Th>Ngày sinh</Th>
                  <Th>SĐT / Phụ huynh</Th>
                  <Th>Cấp đai</Th>
                  <Th>Trạng thái</Th>
                  {isAdminOrOwner && <Th className="text-right">Hành động</Th>}
                </Tr>
              </Thead>
              <Tbody>
                {activeStudents.length === 0 ? (
                  <Tr>
                    <Td colSpan={isAdminOrOwner ? 6 : 5} className="text-center text-secondary">
                      <EmptyState 
                        title="Lớp chưa có học viên" 
                        description="Vui lòng bấm Thêm Học Viên để ghi danh vào lớp." 
                        icon="school"
                      />
                    </Td>
                  </Tr>
                ) : (
                  activeStudents.map((student: any) => (
                    <Tr key={student.id}>
                      <Td>
                        <div className="font-semibold text-main">{student.name}</div>
                      </Td>
                      <Td className="text-main">
                        {student.dob ? new Date(student.dob).toLocaleDateString('vi-VN') : 'N/A'}
                      </Td>
                      <Td>
                        <div className="text-main">{student.phone || student.parent_phone || 'N/A'}</div>
                        <div className="text-xs text-secondary">{student.parent_name}</div>
                      </Td>
                      <Td>
                        {student.organization_belts ? (
                          <Badge variant="primary">{student.organization_belts.name}</Badge>
                        ) : (
                          <span className="text-secondary text-sm">Chưa có</span>
                        )}
                      </Td>
                      <Td>
                        <Badge variant={student.status === 'active' ? 'success' : 'default'}>
                          {student.status === 'active' ? 'Hoạt động' : 'Tạm nghỉ'}
                        </Badge>
                      </Td>
                      {isAdminOrOwner && (
                        <Td className="text-right">
                          <div className="flex justify-end gap-2">
                            <Button 
                              variant="ghost"
                              size="sm"
                              onClick={() => handleEditStudent(student)}
                              title="Sửa"
                              leftIcon={<span className="material-icons-round text-[18px]">edit</span>}
                            >
                              Sửa
                            </Button>
                            <Button 
                              variant="ghost"
                              size="sm"
                              className="text-danger hover:bg-danger-bg"
                              onClick={() => handleRemoveStudent(student)}
                              title="Loại khỏi lớp"
                              disabled={loading}
                              leftIcon={<span className="material-icons-round text-[18px]">person_remove</span>}
                            >
                              Loại
                            </Button>
                          </div>
                        </Td>
                      )}
                    </Tr>
                  ))
                )}
              </Tbody>
            </Table>
          </div>
        </Card>
      </div>

      {/* Student Modal */}
      <Modal isOpen={isStudentModalOpen} onClose={loading ? () => {} : resetForms}>
        <ModalHeader title={editingStudentId ? 'Sửa thông tin học viên' : 'Thêm học viên mới'} onClose={loading ? () => {} : resetForms} />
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
              onChange={e => setStudentForm({...studentForm, name: e.target.value})} 
            />
            <Input 
              label="Ngày sinh *" 
              type="date"
              required 
              value={studentForm.dob} 
              onChange={e => setStudentForm({...studentForm, dob: e.target.value})} 
            />
            <Input 
              label="Số điện thoại" 
              value={studentForm.phone} 
              onChange={e => setStudentForm({...studentForm, phone: e.target.value})} 
            />
            <Input 
              label="Tên phụ huynh" 
              value={studentForm.parent_name} 
              onChange={e => setStudentForm({...studentForm, parent_name: e.target.value})} 
            />
            <Input 
              label="SĐT phụ huynh" 
              value={studentForm.parent_phone} 
              onChange={e => setStudentForm({...studentForm, parent_phone: e.target.value})} 
            />
            
            <Select 
              label="Đai hiện tại"
              value={studentForm.current_belt_id} 
              onChange={e => setStudentForm({...studentForm, current_belt_id: e.target.value})} 
              options={[
                { value: '', label: '-- Chọn đai --' },
                ...activeBelts.map((b: any) => ({ value: b.id, label: b.name }))
              ]}
            />
            
            <Select 
              label="Chuyển lớp"
              value={studentForm.class_id} 
              onChange={e => setStudentForm({...studentForm, class_id: e.target.value})} 
              options={[
                { value: '', label: '-- Chỉ ghi danh, không xếp lớp --' },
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

      {/* Coach Modal */}
      <Modal isOpen={isCoachModalOpen} onClose={loading ? () => {} : () => setIsCoachModalOpen(false)}>
        <ModalHeader title="Thêm Huấn Luyện Viên" onClose={loading ? () => {} : () => setIsCoachModalOpen(false)} />
        <ModalBody>
          {error && (
            <div className="bg-danger-bg border border-danger text-danger px-4 py-3 rounded-md text-sm mb-5 flex items-center gap-2">
              <span className="material-icons-round text-lg">error_outline</span>
              <span>{error}</span>
            </div>
          )}
          <form id="coach-form" onSubmit={handleCoachSubmit} style={{ display: 'grid', gap: '16px' }}>
            <Select 
              label="Chọn Huấn Luyện Viên *" 
              required 
              value={coachForm.coach_id} 
              onChange={e => setCoachForm({...coachForm, coach_id: e.target.value})}
              options={[
                { value: '', label: '-- Chọn HLV --' },
                ...activeCoaches.filter((c: any) => !classDetails.coaches?.some((ec: any) => ec.coach_id === c.id)).map((c: any) => ({ value: c.id, label: c.name }))
              ]}
            />
            <Select 
              label="Vai trò *" 
              required 
              value={coachForm.role} 
              onChange={e => setCoachForm({...coachForm, role: e.target.value as any})}
              options={[
                { value: 'HEAD_COACH', label: 'HLV Trưởng' },
                { value: 'ASSISTANT_COACH', label: 'HLV Phụ' }
              ]}
            />
          </form>
        </ModalBody>
        <ModalFooter>
          <Button type="button" variant="secondary" onClick={() => setIsCoachModalOpen(false)} disabled={loading}>Hủy</Button>
          <Button type="submit" form="coach-form" isLoading={loading} variant="primary">Lưu</Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}
