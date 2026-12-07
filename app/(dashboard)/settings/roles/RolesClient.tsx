'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import type { OrganizationRole, OrganizationRoleDefinition } from '@/types/organization';
import { PERMISSION_GROUPS } from '@/utils/auth/role-permissions';
import { Badge } from '@/app/components/ui/Badge';
import { Button } from '@/app/components/ui/Button';
import { EmptyState } from '@/app/components/ui/EmptyState';
import { Input } from '@/app/components/ui/Input';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/app/components/ui/Modal';
import { PageHeader } from '@/app/components/ui/PageHeader';
import { RoleBadge } from '@/app/components/ui/RoleBadge';
import { SettingsNavTabs } from '../components/SettingsNavTabs';
import { deleteRoleAction, resetRoleAction, saveRoleAction } from './actions';
import { EditRolePermissionsModal } from './components/EditRolePermissionsModal';
import styles from './RolesClient.module.css';

const permissions = PERMISSION_GROUPS.flatMap(group => group.permissions);
const filters = [
  { id: 'all', label: 'Tất cả' },
  { id: 'system', label: 'Mặc định' },
  { id: 'custom', label: 'Tùy chỉnh' },
] as const;

type Confirmation = { role: OrganizationRoleDefinition; action: 'reset' | 'delete' };

export default function RolesClient({
  roles,
  currentUserRole,
}: {
  roles: OrganizationRoleDefinition[];
  currentUserRole?: OrganizationRole;
}) {
  const router = useRouter();
  const [isRefreshing, startRefresh] = useTransition();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<(typeof filters)[number]['id']>('all');
  const [editor, setEditor] = useState<{ role?: OrganizationRoleDefinition }>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [confirmationError, setConfirmationError] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const canManage = currentUserRole === 'admin' || currentUserRole === 'owner';
  const busy = saving || isRefreshing;
  const term = search.trim().normalize('NFC').toLocaleLowerCase('vi');

  const visibleRoles = roles.filter(role => (
    (filter === 'all' || (filter === 'system') === role.is_system) &&
    (!term || [role.name, role.description].some(text => text?.normalize('NFC').toLocaleLowerCase('vi').includes(term)))
  ));

  async function saveRole(input: Parameters<typeof saveRoleAction>[0]) {
    setSaving(true);
    try {
      const result = await saveRoleAction(input);
      if (!result.success) return result.error ?? 'Không lưu được vai trò.';
      setEditor(undefined);
      if (!input.id) {
        setFilter('custom');
        setSearch('');
      }
      setMessage('Đã lưu vai trò.');
      startRefresh(() => router.refresh());
    } catch {
      return 'Không xác nhận được việc lưu. Hãy tải lại trang để kiểm tra.';
    } finally {
      setSaving(false);
    }
  }

  async function confirmChange() {
    if (!confirmation) return;
    const { action, role } = confirmation;
    setSaving(true);
    setConfirmationError('');
    try {
      const result = action === 'reset'
        ? await resetRoleAction(role.base_role)
        : await deleteRoleAction(role.id);
      if (!result.success) {
        setConfirmationError(result.error ?? 'Không thực hiện được thao tác.');
        return;
      }
      setConfirmation(undefined);
      setMessage(action === 'reset' ? 'Đã khôi phục quyền mặc định.' : 'Đã xóa vai trò.');
      startRefresh(() => router.refresh());
    } catch {
      setConfirmationError('Không xác nhận được thao tác. Hãy tải lại trang để kiểm tra.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex-col gap-6">
      <PageHeader
        title="Vai trò & quyền"
        description="Xem và quản lý quyền truy cập của từng vai trò."
        primaryAction={canManage && (
          <Button onClick={() => { setMessage(''); setEditor({}); }} disabled={busy}>
            Thêm vai trò
          </Button>
        )}
      />
      <SettingsNavTabs />
      <div className={styles.toolbar}>
        <Input aria-label="Tìm vai trò" placeholder="Tìm vai trò…" type="search" value={search} onChange={event => setSearch(event.target.value)} />
        <div className={styles.filters} aria-label="Lọc vai trò" role="group">
          {filters.map(item => (
            <Button key={item.id} size="sm" variant={filter === item.id ? 'primary' : 'secondary'}
              aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>
              {item.label}
            </Button>
          ))}
        </div>
      </div>

      {message && <p className={styles.message} role="status">{message}</p>}

      {visibleRoles.length === 0 ? (
        <EmptyState
          icon="admin_panel_settings"
          title={term ? 'Không tìm thấy vai trò' : 'Chưa có vai trò tùy chỉnh'}
          action={term && <Button variant="secondary" onClick={() => setSearch('')}>Xóa tìm kiếm</Button>}
        />
      ) : (
        <div className={styles.list} aria-busy={isRefreshing}>
          {visibleRoles.map(role => {
            const fullAccess = role.base_role === 'owner' || role.base_role === 'admin';
            const legacyTitle = role.id.startsWith('legacy-');
            const selected = permissions.filter(permission => role.permissions.includes(permission.key));
            const label = `role-${role.id}`;

            return (
              <article key={role.id} className={styles.card} aria-labelledby={label}>
                <div className={styles.row}>
                  <div className={styles.identity}>
                    <div className={styles.title}>
                      <h2 id={label}>{role.name}</h2>
                      {!role.is_system && <RoleBadge role={role.base_role} />}
                      {legacyTitle && <Badge variant="warning">Chức danh cũ</Badge>}
                    </div>
                    {role.description && !legacyTitle && <p>{role.description}</p>}
                  </div>
                  <div className={styles.actions}>
                    <span className={styles.count}>{role.member_count ?? 0} thành viên</span>
                    {canManage && !fullAccess && !legacyTitle && (
                      <>
                        <Button size="sm" variant="secondary" disabled={busy}
                          onClick={() => { setMessage(''); setEditor({ role }); }}>
                          Chỉnh sửa
                        </Button>
                        <Button size="sm" variant={role.is_system ? 'secondary' : 'ghost'} disabled={busy || (!role.is_system && !!role.member_count)}
                          title={!role.is_system && role.member_count ? 'Chuyển thành viên sang vai trò khác trước khi xóa' : undefined}
                          onClick={() => {
                            setMessage('');
                            setConfirmationError('');
                            setConfirmation({ role, action: role.is_system ? 'reset' : 'delete' });
                          }}>
                          {role.is_system ? 'Đặt lại' : 'Xóa'}
                        </Button>
                      </>
                    )}
                  </div>
                </div>

                {legacyTitle ? (
                  <p className={styles.access}>Quyền được lưu theo từng thành viên.</p>
                ) : fullAccess ? (
                  <p className={styles.access}>Toàn quyền quản lý</p>
                ) : selected.length === 0 ? (
                  <p className={styles.access}>Quyền theo phạm vi được phân công</p>
                ) : (
                  <details className={styles.access}>
                    <summary>{selected.length} quyền quản lý</summary>
                    <ul className={styles.permissions}>
                      {selected.map(permission => <li key={permission.key}>{permission.label}</li>)}
                    </ul>
                  </details>
                )}
              </article>
            );
          })}
        </div>
      )}

      {editor && <EditRolePermissionsModal role={editor.role} onClose={() => setEditor(undefined)} onSave={saveRole} saving={saving} />}

      {confirmation && (
        <Modal isOpen onClose={() => { if (!saving) setConfirmation(undefined); }}>
          <ModalHeader title={confirmation.action === 'reset' ? 'Đặt lại quyền' : 'Xóa vai trò'}
            onClose={saving ? undefined : () => setConfirmation(undefined)} />
          <ModalBody>
            <p>{confirmation.action === 'reset'
              ? `Áp dụng lại quyền mặc định của ${confirmation.role.name} cho thành viên giữ vai trò này.`
              : `Xóa vai trò ${confirmation.role.name} khỏi trung tâm?`}</p>
            {confirmationError && <p className={styles.error} role="alert">{confirmationError}</p>}
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" disabled={saving} onClick={() => setConfirmation(undefined)}>Hủy</Button>
            <Button variant={confirmation.action === 'delete' ? 'danger' : 'primary'} isLoading={saving} onClick={confirmChange}>
              {confirmation.action === 'reset' ? 'Đặt lại' : 'Xóa vai trò'}
            </Button>
          </ModalFooter>
        </Modal>
      )}
    </div>
  );
}
