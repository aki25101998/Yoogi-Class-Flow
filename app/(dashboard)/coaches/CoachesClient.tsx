'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { useQueryClient } from '@tanstack/react-query';
import {
  changeRoleAction,
  importCoachesBatchAction,
  inviteMemberAction,
  reactivateMemberAction,
  removeMemberAction,
  revokeInvitationAction,
  suspendMemberAction,
  updateCoachNicknameAction,
} from './actions';
import { useCoaches } from '@/hooks/useCoaches';
import { useDashboardContext } from '../DashboardProvider';
import { CoachesImportDef, CoachesExportDef } from '@/services/excel/definitions/coaches.def';
import type { OrganizationRole, OrganizationRoleDefinition } from '@/types/organization';
import { PageHeader } from '@/app/components/ui/PageHeader';
import { Button } from '@/app/components/ui/Button';
import { Input, Select } from '@/app/components/ui/Input';
import { Badge } from '@/app/components/ui/Badge';
import { RoleBadge } from '@/app/components/ui/RoleBadge';
import { ChangeRoleModal } from '@/app/components/ui/ChangeRoleModal';
import { Modal, ModalHeader, ModalBody, ModalFooter } from '@/app/components/ui/Modal';
import { EmptyState } from '@/app/components/ui/EmptyState';
import { CoachQuickProfileModal } from '@/app/components/ui/CoachQuickProfileModal';
import styles from '@/app/styles/page-standard.module.css';
import localStyles from './Coaches.module.css';

const ImportModal = dynamic(() => import('@/app/components/excel/ImportModal').then(module => module.ImportModal), { ssr: false });
const ExportButton = dynamic(() => import('@/app/components/excel/ExportButton').then(module => module.ExportButton), { ssr: false });

type DirectoryFilter = 'active' | 'coaches' | 'admins' | 'suspended' | 'invitations';

interface PendingInvitation {
  id: string;
  email: string;
  role: OrganizationRole;
  custom_role_title?: string | null;
  permissions?: string[] | null;
  created_at?: string;
}

interface CoachesClientProps {
  initialInvitations: PendingInvitation[];
  customRoles: OrganizationRoleDefinition[];
  currentUserRole?: OrganizationRole;
  currentUserId?: string;
  openInvite?: boolean;
  initialFilter?: DirectoryFilter;
}

const ROLE_SORT_ORDER: Record<string, number> = {
  owner: 0,
  admin: 1,
  head_coach: 2,
  assistant_coach: 3,
};

function getCustomTitle(customRoleTitle?: string | null, permissions?: string[] | null): string {
  if (customRoleTitle && customRoleTitle.trim()) return customRoleTitle.trim();
  const tag = (permissions || []).find(p => typeof p === 'string' && p.startsWith('title:'));
  return tag ? tag.replace('title:', '').trim() : '';
}

function isPlaceholderEmail(email?: string | null): boolean {
  return Boolean(email && email.endsWith('@yoogi.invalid'));
}

export default function CoachesClient({
  initialInvitations,
  customRoles,
  currentUserRole,
  currentUserId,
  openInvite = false,
  initialFilter = 'active',
}: CoachesClientProps) {
  const router = useRouter();
  const { context } = useDashboardContext();
  const organizationId = context?.organization?.id;
  const resolvedRole = currentUserRole ?? context?.membership?.role;
  const resolvedUserId = currentUserId ?? context?.membership?.id;
  const isAdminOrOwner = resolvedRole === 'admin' || resolvedRole === 'owner';

  const { members, isLoading, error, refetch } = useCoaches(organizationId);
  const queryClient = useQueryClient();

  const [filter, setFilter] = useState<DirectoryFilter>(initialFilter);
  const [search, setSearch] = useState('');
  const [actionError, setActionError] = useState('');
  const [actionLoading, setActionLoading] = useState(false);

  // Action menu state
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  // Invite modal state
  const [isInviteOpen, setIsInviteOpen] = useState(Boolean(openInvite && isAdminOrOwner));
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRoleValue, setInviteRoleValue] = useState('assistant_coach');
  const [inviteCustomTitle, setInviteCustomTitle] = useState('');
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteError, setInviteError] = useState('');
  const [inviteLink, setInviteLink] = useState('');
  const [copyMessage, setCopyMessage] = useState('');

  // Quick profile / Nickname / Excel modals
  const [showImport, setShowImport] = useState(false);
  const [profileCoachId, setProfileCoachId] = useState<string>();
  const [nicknameCoach, setNicknameCoach] = useState<{ id: string; name: string }>();
  const [nickname, setNickname] = useState('');
  const [nicknameError, setNicknameError] = useState('');
  const [savingNickname, setSavingNickname] = useState(false);

  // Change role modal state
  const [selectedMember, setSelectedMember] = useState<{
    id: string;
    role: OrganizationRole;
    customRoleTitle?: string;
    name: string;
  } | null>(null);
  const [roleLoading, setRoleLoading] = useState(false);
  const [roleError, setRoleError] = useState('');

  const assignableRoles = useMemo(
    () => customRoles.filter(item =>
      item.base_role === 'head_coach'
      || item.base_role === 'assistant_coach'
      || (item.base_role === 'admin' && resolvedRole === 'owner')
    ),
    [customRoles, resolvedRole],
  );
  const selectedCustomInviteRole = assignableRoles.find(item => `custom:${item.id}` === inviteRoleValue);

  // Close row dropdown menu on outside click or Escape
  useEffect(() => {
    if (!openMenuId) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(event.target as Node)) {
        setOpenMenuId(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenMenuId(null);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenuId]);

  const refreshDirectory = () => {
    void queryClient.invalidateQueries({ queryKey: ['coaches', organizationId] });
    void queryClient.invalidateQueries({ queryKey: ['activeCoaches', organizationId] });
    router.refresh();
  };

  // Counts
  const activeMembers = useMemo(() => members.filter(m => m.status === 'active'), [members]);
  const coachMembers = useMemo(
    () => activeMembers.filter(m => m.role === 'head_coach' || m.role === 'assistant_coach'),
    [activeMembers],
  );
  const adminMembers = useMemo(
    () => activeMembers.filter(m => m.role === 'owner' || m.role === 'admin'),
    [activeMembers],
  );
  const suspendedMembers = useMemo(() => members.filter(m => m.status === 'suspended'), [members]);

  const term = search.trim().toLowerCase();

  const filteredMembers = useMemo(() => {
    if (filter === 'invitations') return [];
    const source = filter === 'coaches'
      ? coachMembers
      : filter === 'admins'
        ? adminMembers
        : filter === 'suspended'
          ? suspendedMembers
          : activeMembers;

    const filtered = !term
      ? source
      : source.filter(m => {
        const customTitle = getCustomTitle(m.custom_role_title, m.permissions);
        const searchableEmail = isPlaceholderEmail(m.email) ? '' : m.email;
        return [m.name, m.originalName, m.nickname, searchableEmail, customTitle]
          .some(value => value?.toLowerCase().includes(term));
      });

    return [...filtered].sort((a, b) => {
      const rankDiff = (ROLE_SORT_ORDER[a.role] ?? 99) - (ROLE_SORT_ORDER[b.role] ?? 99);
      if (rankDiff !== 0) return rankDiff;
      return (a.name || '').localeCompare(b.name || '', 'vi');
    });
  }, [filter, coachMembers, adminMembers, suspendedMembers, activeMembers, term]);

  const filteredInvitations = useMemo(() => {
    if (filter !== 'invitations') return [];
    if (!term) return initialInvitations;
    return initialInvitations.filter(inv => {
      const customTitle = getCustomTitle(inv.custom_role_title, inv.permissions);
      return [inv.email, customTitle].some(value => value?.toLowerCase().includes(term));
    });
  }, [filter, initialInvitations, term]);

  const resetInviteModal = () => {
    setIsInviteOpen(false);
    setInviteEmail('');
    setInviteRoleValue('assistant_coach');
    setInviteCustomTitle('');
    setInviteError('');
    setInviteLink('');
    setCopyMessage('');
  };

  const copyText = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      setCopyMessage('Đã sao chép liên kết lời mời.');
    } catch {
      setCopyMessage('Không tự sao chép được — hãy bôi đen và copy liên kết bên dưới.');
    }
  };

  const handleInviteSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (inviteLoading) return;
    setInviteError('');
    setInviteLoading(true);
    try {
      const res = await inviteMemberAction(
        inviteEmail.trim(),
        selectedCustomInviteRole?.base_role ?? (inviteRoleValue as OrganizationRole),
        selectedCustomInviteRole?.name ?? (inviteCustomTitle.trim() || undefined),
      );
      if (res.success && res.invitationUrl) {
        setInviteLink(res.invitationUrl);
        setCopyMessage('Đã tạo lời mời. Sao chép liên kết và gửi cho người được mời.');
        setInviteEmail('');
        setInviteCustomTitle('');
        setFilter('invitations');
        setSearch('');
        refreshDirectory();
      } else {
        setInviteError(res.error || 'Không tạo được lời mời.');
      }
    } catch {
      setInviteError('Chưa xác nhận được lời mời. Hãy tải lại để kiểm tra.');
    } finally {
      setInviteLoading(false);
    }
  };

  const handleSaveNickname = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!nicknameCoach || savingNickname) return;
    setSavingNickname(true);
    setNicknameError('');
    try {
      const res = await updateCoachNicknameAction(nicknameCoach.id, nickname);
      if (!res.success) {
        setNicknameError(res.error || 'Không lưu được tên gọi.');
        return;
      }
      refreshDirectory();
      setNicknameCoach(undefined);
    } catch {
      setNicknameError('Chưa xác nhận được thay đổi. Hãy thử lại.');
    } finally {
      setSavingNickname(false);
    }
  };

  const handleSaveRole = async (newRole: OrganizationRole, customTitle?: string) => {
    if (!selectedMember) return;
    setRoleLoading(true);
    setRoleError('');
    try {
      const res = await changeRoleAction(selectedMember.id, newRole, customTitle);
      if (res.success) {
        setSelectedMember(null);
        refreshDirectory();
      } else {
        setRoleError(res.error || 'Không đổi được vai trò.');
      }
    } catch {
      setRoleError('Chưa xác nhận được việc đổi vai trò. Hãy tải lại trang để kiểm tra.');
    } finally {
      setRoleLoading(false);
    }
  };

  const handleToggleSuspend = async (memberId: string, isSuspended: boolean) => {
    setOpenMenuId(null);
    if (!isSuspended && !window.confirm('Tạm ngưng tài khoản này? Thành viên sẽ mất quyền truy cập trung tâm.')) return;
    setActionLoading(true);
    setActionError('');
    try {
      const res = await (isSuspended ? reactivateMemberAction(memberId) : suspendMemberAction(memberId));
      if (res.success) refreshDirectory();
      else setActionError(res.error || 'Không cập nhật được trạng thái tài khoản.');
    } catch {
      setActionError('Chưa xác nhận được trạng thái tài khoản.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleRemoveMember = async (memberId: string, name: string) => {
    setOpenMenuId(null);
    if (!window.confirm(`Bạn có chắc muốn xóa "${name}" khỏi trung tâm?`)) return;
    setActionLoading(true);
    setActionError('');
    try {
      const res = await removeMemberAction(memberId);
      if (res.success) refreshDirectory();
      else setActionError(res.error || 'Không xóa được thành viên.');
    } catch {
      setActionError('Chưa xác nhận được việc xóa thành viên.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleRevokeInvitation = async (inv: PendingInvitation) => {
    if (!window.confirm(`Thu hồi lời mời gửi tới "${inv.email}"?`)) return;
    setActionLoading(true);
    setActionError('');
    try {
      const res = await revokeInvitationAction(inv.id);
      if (res.success) refreshDirectory();
      else setActionError(res.error || 'Không thu hồi được lời mời.');
    } catch {
      setActionError('Chưa xác nhận được việc thu hồi lời mời.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleCopyInviteRow = async (inv: PendingInvitation) => {
    const link = new URL(`/invite/${inv.id}`, window.location.origin).href;
    await copyText(link);
    setInviteLink(link);
    setIsInviteOpen(true);
  };

  const isEmpty = filter === 'invitations'
    ? filteredInvitations.length === 0
    : filteredMembers.length === 0;

  return (
    <div className={localStyles.page}>
      <PageHeader
        title="Huấn luyện viên"
        description="Quản lý hồ sơ chuyên môn, lớp phụ trách, vai trò và lời mời ngay tại một nơi"
        primaryAction={isAdminOrOwner ? (
          <div className={localStyles.headerActions}>
            <ExportButton data={activeMembers} definition={CoachesExportDef} />
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowImport(true)}
              leftIcon={<span className="material-icons-round" style={{ fontSize: 18 }}>upload_file</span>}
            >
              Nhập Excel
            </Button>
            <Button
              type="button"
              onClick={() => {
                setInviteError('');
                setInviteLink('');
                setCopyMessage('');
                setIsInviteOpen(true);
              }}
              leftIcon={<span className="material-icons-round" style={{ fontSize: 18 }}>person_add</span>}
            >
              Mời thành viên
            </Button>
          </div>
        ) : (
          <ExportButton data={activeMembers} definition={CoachesExportDef} />
        )}
      />

      {actionError && (
        <div className={localStyles.errorAlert} role="alert">
          <span className="material-icons-round" style={{ fontSize: 18 }}>error_outline</span>
          <span>{actionError}</span>
        </div>
      )}

      {filter !== 'invitations' && initialInvitations.length > 0 && (
        <div className={localStyles.pendingBanner}>
          <div className={localStyles.pendingBannerLeft}>
            <span className={`material-icons-round ${localStyles.pendingBannerIcon}`} aria-hidden="true">mail_outline</span>
            <span>Có <strong>{initialInvitations.length}</strong> lời mời đang chờ chấp thuận.</span>
          </div>
          <button type="button" className={localStyles.pendingBannerBtn} onClick={() => setFilter('invitations')}>
            Xem lời mời →
          </button>
        </div>
      )}

      {/* Streamlined toolbar with live pill counts (replaces bulky 4-KPI banner) */}
      <div className={styles.toolbar}>
        <div className={styles.searchWrapper}>
          <span className={`${styles.searchIcon} material-icons-round`} aria-hidden="true">search</span>
          <input
            className={styles.searchInput}
            aria-label="Tìm huấn luyện viên hoặc thành viên"
            placeholder="Tìm tên, email hoặc chức danh..."
            value={search}
            onChange={event => setSearch(event.target.value)}
          />
          {search && (
            <button
              type="button"
              className={styles.searchClearBtn}
              onClick={() => setSearch('')}
              aria-label="Xóa tìm kiếm"
            >
              <span className="material-icons-round" style={{ fontSize: 18 }}>close</span>
            </button>
          )}
        </div>

        <div className={styles.filterGroup}>
          <button
            type="button"
            aria-pressed={filter === 'active'}
            className={`${styles.filterPill} ${filter === 'active' ? styles.filterPillActive : ''}`}
            onClick={() => setFilter('active')}
          >
            Hoạt động <span className={styles.filterPillCount}>{activeMembers.length}</span>
          </button>
          <button
            type="button"
            aria-pressed={filter === 'coaches'}
            className={`${styles.filterPill} ${filter === 'coaches' ? styles.filterPillActive : ''}`}
            onClick={() => setFilter('coaches')}
          >
            HLV <span className={styles.filterPillCount}>{coachMembers.length}</span>
          </button>
          <button
            type="button"
            aria-pressed={filter === 'admins'}
            className={`${styles.filterPill} ${filter === 'admins' ? styles.filterPillActive : ''}`}
            onClick={() => setFilter('admins')}
          >
            Quản trị <span className={styles.filterPillCount}>{adminMembers.length}</span>
          </button>
          {(suspendedMembers.length > 0 || filter === 'suspended') && (
            <button
              type="button"
              aria-pressed={filter === 'suspended'}
              className={`${styles.filterPill} ${filter === 'suspended' ? styles.filterPillActive : ''}`}
              onClick={() => setFilter('suspended')}
            >
              Tạm ngưng <span className={styles.filterPillCount}>{suspendedMembers.length}</span>
            </button>
          )}
          <button
            type="button"
            aria-pressed={filter === 'invitations'}
            className={`${styles.filterPill} ${filter === 'invitations' ? styles.filterPillActive : ''}`}
            onClick={() => setFilter('invitations')}
          >
            Lời mời chờ <span className={styles.filterPillCount}>{initialInvitations.length}</span>
          </button>
        </div>
      </div>

      {/* Directory List */}
      {error && filter !== 'invitations' ? (
        <EmptyState
          title="Không tải được danh sách"
          description="Hãy thử tải lại dữ liệu."
          action={<Button onClick={() => refetch()}>Thử lại</Button>}
        />
      ) : isLoading && filter !== 'invitations' ? (
        <p role="status" className={localStyles.loadingText}>Đang tải danh sách đội ngũ…</p>
      ) : isEmpty ? (
        <EmptyState
          title={filter === 'invitations' ? 'Không có lời mời nào đang chờ' : 'Chưa có thành viên phù hợp'}
          description={
            search
              ? `Không tìm thấy kết quả khớp với "${search}".`
              : filter === 'invitations'
                ? 'Bấm "Mời thành viên" để tạo liên kết mời HLV hoặc quản trị viên.'
                : 'Thử đổi bộ lọc hoặc mời thành viên mới.'
          }
          icon={filter === 'invitations' ? 'mail_outline' : 'people'}
          action={search ? (
            <Button variant="outline" size="sm" onClick={() => setSearch('')}>Xóa tìm kiếm</Button>
          ) : undefined}
        />
      ) : (
        <div className={localStyles.list}>
          <div className={localStyles.listHeader}>
            <div>Thành viên</div>
            <div>Vai trò</div>
            <div>Phụ trách</div>
            <div>Trạng thái</div>
            <div className={localStyles.actionsHeading}>Thao tác</div>
          </div>

          {filter !== 'invitations' && filteredMembers.map(member => {
            const isSelf = member.id === resolvedUserId;
            const isOwner = member.role === 'owner';
            const isSuspended = member.status === 'suspended';
            const noEmail = !member.email || member.email === '-' || isPlaceholderEmail(member.email);
            const customTitle = getCustomTitle(member.custom_role_title, member.permissions);
            const canManageThisMember = isAdminOrOwner && !isSelf && !(resolvedRole === 'admin' && isOwner);
            const hasMoreMenu = Boolean(canManageThisMember || (isAdminOrOwner && member.coachId));
            const isMenuOpen = openMenuId === member.id;

            return (
              <div
                key={member.id}
                className={`${localStyles.row} ${isMenuOpen ? localStyles.rowMenuOpen : ''}`}
              >
                {/* 1. Identity */}
                <div className={localStyles.colPerson}>
                  <div className={`${localStyles.avatar} ${isOwner ? localStyles.avatarOwner : ''}`}>
                    {member.photoUrl ? (
                      <img src={member.photoUrl} alt="" className={localStyles.avatarImg} />
                    ) : (
                      <span>{member.name?.charAt(0).toUpperCase() || 'H'}</span>
                    )}
                  </div>
                  <div className={localStyles.personInfo}>
                    <div className={localStyles.personNameRow}>
                      <span className={localStyles.personName} title={member.name}>{member.name}</span>
                      {isSelf && <Badge variant="info">Bạn</Badge>}
                    </div>
                    <div className={`${localStyles.personSub} ${noEmail ? localStyles.personSubMuted : ''}`}>
                      {noEmail ? 'Chưa gắn email đăng nhập' : member.email}
                    </div>
                  </div>
                </div>

                {/* 2. Role */}
                <div className={localStyles.colRole}>
                  <RoleBadge role={member.role} customTitle={customTitle} />
                </div>

                {/* 3. Assigned Classes */}
                <div className={localStyles.colClasses}>
                  {member.coachId ? (
                    <span className={localStyles.classCount}>{member.classCount} lớp</span>
                  ) : (
                    <span className={localStyles.classCountMuted}>—</span>
                  )}
                </div>

                {/* 4. Status */}
                <div className={localStyles.colStatus}>
                  <Badge variant={isSuspended ? 'warning' : 'success'}>
                    {isSuspended ? 'Tạm ngưng' : 'Hoạt động'}
                  </Badge>
                </div>

                {/* 5. Actions */}
                <div
                  className={localStyles.colActions}
                  ref={isMenuOpen ? menuContainerRef : undefined}
                >
                  {isAdminOrOwner && member.coachId && (
                    <button
                      type="button"
                      className={localStyles.profileBtn}
                      disabled={actionLoading}
                      onClick={() => setProfileCoachId(member.coachId)}
                    >
                      Hồ sơ
                    </button>
                  )}

                  {isSelf && !member.coachId && (
                    <span className={localStyles.selfTag}>Tài khoản của bạn</span>
                  )}

                  {hasMoreMenu && (
                    <>
                      <button
                        type="button"
                        className={`${localStyles.moreBtn} ${isMenuOpen ? localStyles.moreBtnActive : ''}`}
                        aria-label={`Tùy chọn cho ${member.name}`}
                        aria-haspopup="menu"
                        aria-expanded={isMenuOpen}
                        disabled={actionLoading}
                        onClick={() => setOpenMenuId(isMenuOpen ? null : member.id)}
                      >
                        <span className="material-icons-round" style={{ fontSize: 18 }}>more_horiz</span>
                      </button>

                      {isMenuOpen && (
                        <div className={localStyles.menuDropdown} role="menu">
                          {isAdminOrOwner && member.coachId && (
                            <button
                              type="button"
                              role="menuitem"
                              className={localStyles.menuItem}
                              onClick={() => {
                                setOpenMenuId(null);
                                if (!member.coachId) return;
                                setNicknameCoach({ id: member.coachId, name: member.originalName });
                                setNickname(member.nickname);
                                setNicknameError('');
                              }}
                            >
                              <span className={`material-icons-round ${localStyles.menuItemIcon}`}>badge</span>
                              <span>Đổi tên gọi</span>
                            </button>
                          )}

                          {canManageThisMember && (
                            <button
                              type="button"
                              role="menuitem"
                              className={localStyles.menuItem}
                              onClick={() => {
                                setOpenMenuId(null);
                                setSelectedMember({
                                  id: member.id,
                                  role: member.role,
                                  customRoleTitle: customTitle,
                                  name: member.originalName || member.name,
                                });
                                setRoleError('');
                              }}
                            >
                              <span className={`material-icons-round ${localStyles.menuItemIcon}`}>admin_panel_settings</span>
                              <span>Đổi vai trò</span>
                            </button>
                          )}

                          {canManageThisMember && !isOwner && (
                            <>
                              <button
                                type="button"
                                role="menuitem"
                                className={localStyles.menuItem}
                                onClick={() => handleToggleSuspend(member.id, isSuspended)}
                              >
                                <span className={`material-icons-round ${localStyles.menuItemIcon}`}>
                                  {isSuspended ? 'play_arrow' : 'pause_circle_outline'}
                                </span>
                                <span>{isSuspended ? 'Kích hoạt lại' : 'Tạm ngưng'}</span>
                              </button>
                              <div className={localStyles.menuDivider} />
                              <button
                                type="button"
                                role="menuitem"
                                className={`${localStyles.menuItem} ${localStyles.menuItemDanger}`}
                                onClick={() => handleRemoveMember(member.id, member.name)}
                              >
                                <span className={`material-icons-round ${localStyles.menuItemIcon}`}>delete_outline</span>
                                <span>Xóa khỏi trung tâm</span>
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}

          {filter === 'invitations' && filteredInvitations.map(inv => {
            const customTitle = getCustomTitle(inv.custom_role_title, inv.permissions);
            return (
              <div key={inv.id} className={localStyles.inviteRow}>
                <div className={localStyles.colPerson}>
                  <div className={`${localStyles.avatar} ${localStyles.avatarInvite}`}>
                    <span className="material-icons-round" style={{ fontSize: 20 }}>mail_outline</span>
                  </div>
                  <div className={localStyles.personInfo}>
                    <span className={localStyles.personName}>{inv.email}</span>
                    <span className={localStyles.personSub}>Chờ người được mời mở liên kết xác nhận</span>
                  </div>
                </div>

                <div className={localStyles.colRole}>
                  <RoleBadge role={inv.role} customTitle={customTitle} />
                </div>

                <div className={localStyles.colClasses}>
                  <span className={localStyles.classCountMuted}>—</span>
                </div>

                <div className={localStyles.colStatus}>
                  <Badge variant="warning">Chờ chấp thuận</Badge>
                </div>

                <div className={localStyles.colActions}>
                  {isAdminOrOwner && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={actionLoading}
                        onClick={() => handleCopyInviteRow(inv)}
                      >
                        Sao chép link
                      </Button>
                      <button
                        type="button"
                        className={localStyles.moreBtn}
                        aria-label={`Thu hồi lời mời ${inv.email}`}
                        title="Thu hồi lời mời"
                        disabled={actionLoading}
                        onClick={() => handleRevokeInvitation(inv)}
                      >
                        <span className="material-icons-round" style={{ fontSize: 18, color: 'var(--danger-text)' }}>
                          delete_outline
                        </span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Invite Member Modal (compact, replaces bulky inline card) */}
      <Modal
        isOpen={isInviteOpen}
        maxWidth="480px"
        onClose={inviteLoading ? () => {} : resetInviteModal}
      >
        <ModalHeader
          title={inviteLink ? 'Liên kết lời mời' : 'Mời thành viên mới'}
          onClose={inviteLoading ? () => {} : resetInviteModal}
        />
        <ModalBody>
          {inviteLink ? (
            <div className={localStyles.inviteLinkBox}>
              <div className={localStyles.inviteSuccessBanner} role="status">
                <span className={`material-icons-round ${localStyles.inviteSuccessIcon}`}>check_circle</span>
                <span>{copyMessage || 'Sao chép liên kết bên dưới và gửi cho người được mời.'}</span>
              </div>
              <Input
                label="Liên kết lời mời (có hiệu lực 7 ngày)"
                value={inviteLink}
                readOnly
                onFocus={event => event.currentTarget.select()}
              />
            </div>
          ) : (
            <form id="invite-member-form" onSubmit={handleInviteSubmit} className={localStyles.inviteFormGrid}>
              {inviteError && (
                <div className={localStyles.errorAlert} role="alert">
                  <span className="material-icons-round" style={{ fontSize: 18 }}>error_outline</span>
                  <span>{inviteError}</span>
                </div>
              )}
              <Input
                label="Email người được mời *"
                type="email"
                value={inviteEmail}
                onChange={event => setInviteEmail(event.target.value)}
                placeholder="name@example.com"
                required
              />
              <Select
                label="Vai trò"
                value={inviteRoleValue}
                onChange={event => setInviteRoleValue(event.target.value)}
                options={[
                  { value: 'assistant_coach', label: 'HLV phụ / Nhân viên' },
                  { value: 'head_coach', label: 'HLV trưởng' },
                  ...(resolvedRole === 'owner' ? [{ value: 'admin', label: 'Quản trị viên' }] : []),
                  ...assignableRoles.map(item => ({ value: `custom:${item.id}`, label: item.name })),
                ]}
              />
              {!selectedCustomInviteRole && (
                <Input
                  label="Chức danh tùy chỉnh (tùy chọn)"
                  value={inviteCustomTitle}
                  onChange={event => setInviteCustomTitle(event.target.value)}
                  placeholder="VD: Quản lý cơ sở, Trợ giảng..."
                />
              )}
              <p className={localStyles.roleHint}>
                Hệ thống sẽ tạo liên kết mời để bạn gửi trực tiếp qua Zalo hoặc email.
              </p>
            </form>
          )}
        </ModalBody>
        <ModalFooter>
          {inviteLink ? (
            <>
              <Button type="button" variant="secondary" onClick={() => { setInviteLink(''); setCopyMessage(''); }}>
                Mời thêm
              </Button>
              <Button
                type="button"
                variant="primary"
                onClick={() => copyText(inviteLink)}
                leftIcon={<span className="material-icons-round" style={{ fontSize: 18 }}>content_copy</span>}
              >
                Sao chép liên kết
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="secondary" onClick={resetInviteModal} disabled={inviteLoading}>
                Hủy
              </Button>
              <Button type="submit" form="invite-member-form" isLoading={inviteLoading} variant="primary">
                Tạo lời mời
              </Button>
            </>
          )}
        </ModalFooter>
      </Modal>

      {/* Excel Import Modal */}
      {showImport && (
        <ImportModal
          isOpen
          onClose={() => setShowImport(false)}
          definition={CoachesImportDef}
          existingRecords={members}
          onImport={async records => {
            const result = await importCoachesBatchAction(records);
            if (result.success) refreshDirectory();
            return result;
          }}
        />
      )}

      {/* Nickname Modal */}
      {nicknameCoach && (
        <Modal isOpen maxWidth="420px" onClose={() => { if (!savingNickname) setNicknameCoach(undefined); }}>
          <ModalHeader
            title={`Đổi tên gọi · ${nicknameCoach.name}`}
            onClose={savingNickname ? undefined : () => setNicknameCoach(undefined)}
          />
          <ModalBody>
            {nicknameError && <p role="alert" className={localStyles.errorAlert}>{nicknameError}</p>}
            <form id="coach-nickname" onSubmit={handleSaveNickname}>
              <Input
                label="Tên gợi nhớ"
                value={nickname}
                onChange={event => setNickname(event.target.value)}
                placeholder="Để trống nếu muốn dùng tên gốc"
              />
            </form>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" disabled={savingNickname} onClick={() => setNicknameCoach(undefined)}>
              Hủy
            </Button>
            <Button type="submit" form="coach-nickname" isLoading={savingNickname}>
              Lưu thay đổi
            </Button>
          </ModalFooter>
        </Modal>
      )}

      {/* Change Role Modal */}
      {selectedMember && (
        <ChangeRoleModal
          isOpen
          onClose={() => { if (!roleLoading) setSelectedMember(null); }}
          currentRole={selectedMember.role}
          currentCustomTitle={selectedMember.customRoleTitle}
          memberName={selectedMember.name}
          canAssignAdmin={resolvedRole === 'owner'}
          availableRoles={assignableRoles.map(item => ({
            code: item.code,
            name: item.name,
            baseRole: item.base_role,
            description: item.description,
          }))}
          error={roleError}
          onSave={handleSaveRole}
          isLoading={roleLoading}
        />
      )}

      {/* Quick Profile Modal */}
      {profileCoachId && (
        <CoachQuickProfileModal
          coachId={profileCoachId}
          isOpen
          onClose={() => setProfileCoachId(undefined)}
        />
      )}
    </div>
  );
}
