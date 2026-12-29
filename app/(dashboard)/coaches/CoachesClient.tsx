'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useQueryClient } from '@tanstack/react-query';
import { importCoachesBatchAction, updateCoachNicknameAction } from './actions';
import { useCoaches } from '@/hooks/useCoaches';
import { useDashboardContext } from '../DashboardProvider';
import { CoachesImportDef, CoachesExportDef } from '@/services/excel/definitions/coaches.def';
import { PageHeader } from '@/app/components/ui/PageHeader';
import { Button } from '@/app/components/ui/Button';
import { Input } from '@/app/components/ui/Input';
import { Badge } from '@/app/components/ui/Badge';
import { RoleBadge } from '@/app/components/ui/RoleBadge';
import { Modal, ModalHeader, ModalBody, ModalFooter } from '@/app/components/ui/Modal';
import { EmptyState } from '@/app/components/ui/EmptyState';
import { CoachQuickProfileModal } from '@/app/components/ui/CoachQuickProfileModal';
import styles from '@/app/styles/page-standard.module.css';

const ImportModal = dynamic(() => import('@/app/components/excel/ImportModal').then(module => module.ImportModal), { ssr: false });
const ExportButton = dynamic(() => import('@/app/components/excel/ExportButton').then(module => module.ExportButton), { ssr: false });

export default function CoachesClient() {
  const { context } = useDashboardContext();
  const organizationId = context?.organization?.id;
  const currentUserRole = context?.membership?.role;
  const canManage = currentUserRole === 'admin' || currentUserRole === 'owner';
  const { members, isLoading, error, refetch } = useCoaches(organizationId);
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<'active' | 'suspended' | 'all'>('active');
  const [search, setSearch] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [profileCoachId, setProfileCoachId] = useState<string>();
  const [nicknameCoach, setNicknameCoach] = useState<{ id: string; name: string }>();
  const [nickname, setNickname] = useState('');
  const [nicknameError, setNicknameError] = useState('');
  const [saving, setSaving] = useState(false);

  const active = members.filter(member => member.status === 'active');
  const term = search.trim().toLowerCase();
  const filtered = members.filter(member => (status === 'all' || member.status === status) && (
    !term || [member.name, member.originalName, member.email].some(value => value?.toLowerCase().includes(term))
  ));

  async function saveNickname(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!nicknameCoach || saving) return;
    setSaving(true);
    setNicknameError('');
    try {
      const result = await updateCoachNicknameAction(nicknameCoach.id, nickname);
      if (!result.success) {
        setNicknameError(result.error || 'Không lưu được tên gọi.');
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ['coaches', organizationId] });
      setNicknameCoach(undefined);
    } catch {
      setNicknameError('Chưa xác nhận được thay đổi. Hãy thử lại.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex-col gap-6">
      <PageHeader title="Huấn luyện viên" description="Hồ sơ chuyên môn và lớp phụ trách"
        primaryAction={canManage ? <Link href="/settings/members?invite=1" className={styles.actionBtnPrimary}>Mời HLV</Link> : undefined} />
      <div className={styles.toolbar}>
        <div className={styles.searchWrapper}>
          <span className={styles.searchIcon + ' material-icons-round'} aria-hidden="true">search</span>
          <input className={styles.searchInput} aria-label="Tìm huấn luyện viên" placeholder="Tìm theo tên hoặc email" value={search}
            onChange={event => setSearch(event.target.value)} />
        </div>
        <div className={styles.filterGroup}>
          {([
            { value: 'active', label: 'Hoạt động' },
            { value: 'suspended', label: 'Tạm ngưng' },
            { value: 'all', label: 'Tất cả' },
          ] as const).map(option => (
            <button key={option.value} type="button" aria-pressed={status === option.value}
              className={[styles.filterPill, status === option.value ? styles.filterPillActive : ''].join(' ')}
              onClick={() => setStatus(option.value)}>{option.label}</button>
          ))}
        </div>
      </div>

      {error ? <EmptyState title="Không tải được danh sách HLV" description="Hãy thử tải lại." action={<Button onClick={() => refetch()}>Thử lại</Button>} />
        : isLoading ? <p role="status">Đang tải huấn luyện viên…</p>
        : !filtered.length ? <EmptyState title="Chưa có HLV phù hợp" description="Thử đổi bộ lọc hoặc tìm theo tên khác." icon="people" />
        : (
          <div className={styles.entityList}>
            {filtered.map(member => (
              <div key={member.id} className={styles.entityCard}>
                <div className={styles.entityAvatar}>
                  {member.photoUrl ? <img src={member.photoUrl} alt="" className={styles.entityAvatarImg} />
                    : <span>{member.name?.charAt(0).toUpperCase() || 'H'}</span>}
                </div>
                <div className={styles.entityMain}>
                  <div className={styles.entityTitleRow}>
                    <span className={styles.entityTitle}>{member.name}</span>
                    {canManage && member.coachId && (
                      <button type="button" className={styles.quickEditBtn} aria-label={'Đổi tên gọi của ' + member.originalName}
                        onClick={() => {
                          if (!member.coachId) return;
                          setNicknameCoach({ id: member.coachId, name: member.originalName });
                          setNickname(member.nickname);
                          setNicknameError('');
                        }}>
                        <span className="material-icons-round" aria-hidden="true">edit</span>
                      </button>
                    )}
                  </div>
                  <div className={styles.entitySubtitle}>
                    {member.email?.endsWith('@yoogi.invalid') ? 'Chưa gắn email đăng nhập' : member.email}
                  </div>
                </div>
                <div className={styles.entityBadge}>
                  {member.status === 'suspended' ? <Badge variant="warning">Tạm ngưng</Badge> : <RoleBadge role={member.role} />}
                </div>
                <div className={styles.entityMetric}><span className={styles.metricLabel}>Phụ trách</span><span className={styles.metricValue}>{member.classCount} lớp</span></div>
                {canManage && member.coachId && <div className={styles.entityActions}>
                  <Button type="button" size="sm" variant="outline" onClick={() => setProfileCoachId(member.coachId)}>Xem hồ sơ</Button>
                </div>}
              </div>
            ))}
          </div>
        )}

      <details>
        <summary>Thao tác khác</summary>
        <div className={styles.sessionActions}>
          <ExportButton data={active} definition={CoachesExportDef} />
          {canManage && <Button variant="outline" onClick={() => setShowImport(true)}>Nhập Excel</Button>}
          {canManage && <Link href="/settings/members?view=coaches" className={styles.actionBtnSecondary}>Quản lý tài khoản HLV</Link>}
        </div>
      </details>

      {showImport && <ImportModal isOpen onClose={() => setShowImport(false)}
        definition={CoachesImportDef} existingRecords={members} onImport={async records => {
          const result = await importCoachesBatchAction(records);
          if (result.success) void queryClient.invalidateQueries({ queryKey: ['coaches', organizationId] });
          return result;
        }} />}

      {nicknameCoach && <Modal isOpen onClose={() => { if (!saving) setNicknameCoach(undefined); }}>
        <ModalHeader title={'Đổi tên gọi · ' + nicknameCoach.name} onClose={saving ? undefined : () => setNicknameCoach(undefined)} />
        <ModalBody>
          {nicknameError && <p role="alert" className="text-danger">{nicknameError}</p>}
          <form id="coach-nickname" onSubmit={saveNickname}>
            <Input label="Tên gợi nhớ" value={nickname} onChange={event => setNickname(event.target.value)} />
          </form>
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" disabled={saving} onClick={() => setNicknameCoach(undefined)}>Hủy</Button>
          <Button type="submit" form="coach-nickname" isLoading={saving}>Lưu thay đổi</Button>
        </ModalFooter>
      </Modal>}

      {profileCoachId && <CoachQuickProfileModal coachId={profileCoachId} isOpen onClose={() => setProfileCoachId(undefined)} />}
    </div>
  );
}
