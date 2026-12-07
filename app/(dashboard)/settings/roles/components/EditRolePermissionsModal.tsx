'use client';

import { useState } from 'react';
import { Button } from '@/app/components/ui/Button';
import { Input, Select } from '@/app/components/ui/Input';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/app/components/ui/Modal';
import { PERMISSION_GROUPS, ROLE_PERMISSION_KEYS } from '@/utils/auth/role-permissions';
import type { OrganizationRole, OrganizationRoleDefinition } from '@/types/organization';
import type { saveRoleAction } from '../actions';
import styles from '../RolesClient.module.css';

const coachRoles = [
  { value: 'assistant_coach', label: 'HLV phụ' },
  { value: 'head_coach', label: 'HLV trưởng' },
];

export function EditRolePermissionsModal({
  role, onClose, onSave, saving,
}: {
  role?: OrganizationRoleDefinition;
  onClose: () => void;
  onSave: (input: Parameters<typeof saveRoleAction>[0]) => Promise<string | undefined>;
  saving: boolean;
}) {
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [baseRole, setBaseRole] = useState<OrganizationRole>(role?.base_role ?? 'assistant_coach');
  const [selected, setSelected] = useState(() => new Set(role?.permissions.filter(key => ROLE_PERMISSION_KEYS.includes(key))));
  const [error, setError] = useState('');
  const fixedName = !!(role?.is_system || role?.member_count);
  const close = () => { if (!saving) onClose(); };

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (!name.trim()) {
      setError('Nhập tên vai trò.');
      return;
    }
    setError((await onSave({ id: role?.id, name, description, base_role: baseRole, permissions: [...selected] })) ?? '');
  }

  function toggle(key: string, checked: boolean) {
    setSelected(previous => {
      const next = new Set(previous);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  return (
    <Modal isOpen onClose={close} maxWidth="680px">
      <ModalHeader title={role ? 'Chỉnh sửa vai trò' : 'Thêm vai trò'} onClose={close} />
      <ModalBody>
        <form id="role-editor" onSubmit={submit} className={styles.form}>
          <Input label="Tên vai trò" maxLength={80} required disabled={saving} readOnly={fixedName} value={name}
            onChange={event => setName(event.target.value)} />
          {!role?.is_system && (
            <Select label="Vai trò nền" options={coachRoles} value={baseRole} disabled={saving || !!role}
              onChange={event => setBaseRole(event.target.value as OrganizationRole)} />
          )}
          <Input label="Mô tả" maxLength={200} disabled={saving} value={description} onChange={event => setDescription(event.target.value)} />
          <p className={styles.formHint}>Quyền quản lý bổ sung cho vai trò này. Mặc định HLV vẫn có thể xem lịch và điểm danh các lớp được giao.</p>
          <div className={styles.permissionGroups}>
            {PERMISSION_GROUPS.map(group => (
              <fieldset key={group.title} className={styles.group} disabled={saving}>
                <legend>{group.title}</legend>
                {group.permissions.map(permission => (
                  <label key={permission.key} className={styles.permissionOption}>
                    <input type="checkbox" checked={selected.has(permission.key)}
                      onChange={event => toggle(permission.key, event.target.checked)} />
                    <span>{permission.label}<small>{permission.description}</small></span>
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
          {error && <p className={styles.error} role="alert">{error}</p>}
        </form>
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" disabled={saving} onClick={onClose}>Hủy</Button>
        <Button type="submit" form="role-editor" isLoading={saving}>Lưu vai trò</Button>
      </ModalFooter>
    </Modal>
  );
}
