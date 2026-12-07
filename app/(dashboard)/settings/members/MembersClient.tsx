'use client';

import { useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { inviteMemberAction, revokeInvitationAction, removeMemberAction, changeRoleAction, reactivateMemberAction, suspendMemberAction } from './actions';
import { useDashboardContext } from '../../DashboardProvider';
import type { OrganizationRole, OrganizationRoleDefinition } from '@/types/organization';
import { RoleBadge } from '@/app/components/ui/RoleBadge';
import { ChangeRoleModal } from '@/app/components/ui/ChangeRoleModal';

// UI Components
import { PageHeader } from '@/app/components/ui/PageHeader';
import { SettingsNavTabs } from '../components/SettingsNavTabs';
import { Button } from '@/app/components/ui/Button';
import { Input, Select } from '@/app/components/ui/Input';
import { Card, CardContent, CardHeader, CardTitle } from '@/app/components/ui/Card';
import { Badge } from '@/app/components/ui/Badge';
import { EmptyState } from '@/app/components/ui/EmptyState';
import styles from '@/app/styles/page-standard.module.css';
import localStyles from './MembersClient.module.css';

export default function MembersClient({ initialMembers: members, initialInvitations: invitations, currentUserRole, currentUserId, openInvite, showCoaches, customRoles }: {
  initialMembers: any[];
  initialInvitations: any[];
  currentUserRole?: OrganizationRole;
  currentUserId?: string;
  openInvite: boolean;
  showCoaches: boolean;
  customRoles: OrganizationRoleDefinition[];
}) {
  const router = useRouter();
  const { context } = useDashboardContext();
  const queryClient = useQueryClient();
  const [isInviting, setIsInviting] = useState(!!openInvite);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('assistant_coach');
  const [inviteCustomTitle, setInviteCustomTitle] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [invitationLink, setInvitationLink] = useState('');
  const [copyMessage, setCopyMessage] = useState('');
  
  // Search & Filter
  const [searchTerm, setSearchTerm] = useState('');
  const [filterRole, setFilterRole] = useState<'all' | 'admins' | 'coaches' | 'invitations'>(showCoaches ? 'coaches' : 'all');

  // Role change state
  const [selectedMember, setSelectedMember] = useState<{ 
    id: string; 
    role: OrganizationRole; 
    customRoleTitle?: string;
    permissions?: string[];
    name: string;
  } | null>(null);
  const [isRoleModalOpen, setIsRoleModalOpen] = useState(false);
  const [roleChangeLoading, setRoleChangeLoading] = useState(false);
  const [roleChangeError, setRoleChangeError] = useState('');

  const isAdminOrOwner = currentUserRole === 'admin' || currentUserRole === 'owner';
  const assignableRoles = customRoles.filter(item => item.base_role === 'head_coach' || item.base_role === 'assistant_coach'
    || (item.base_role === 'admin' && currentUserRole === 'owner'));
  const inviteRole = assignableRoles.find(item => `custom:${item.id}` === role);

  function refreshMembers() {
    void queryClient.invalidateQueries({ queryKey: ['coaches', context?.organization?.id] });
    router.refresh();
  }

  async function copyInvitationLink(link: string) {
    setInvitationLink(link);
    try {
      await navigator.clipboard.writeText(link);
      setCopyMessage('Đã sao chép liên kết lời mời.');
    } catch {
      setCopyMessage('Chọn và sao chép liên kết bên dưới.');
    }
  }

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await inviteMemberAction(email, inviteRole?.base_role ?? role as OrganizationRole,
        inviteRole?.name ?? (inviteCustomTitle.trim() || undefined));
      if (res.success && res.invitationUrl) {
        setInvitationLink(res.invitationUrl);
        setCopyMessage('Đã tạo lời mời. Sao chép liên kết để gửi cho người được mời.');
        setIsInviting(false);
        setEmail('');
        setInviteCustomTitle('');
        setFilterRole('invitations');
        setSearchTerm('');
        refreshMembers();
      } else {
        setError(res.error || 'Không tạo được lời mời.');
      }
    } catch {
      setError('Chưa xác nhận được lời mời. Hãy tải lại để kiểm tra.');
    } finally {
      setLoading(false);
    }
  };

  const handleRevoke = async (id: string) => {
    if (confirm('Bạn có chắc muốn thu hồi lời mời này?')) {
      setLoading(true);
      try {
        const result = await revokeInvitationAction(id);
        if (!result.success) {
          setError(result.error || 'Không thu hồi được lời mời.');
          return;
        }
        setInvitationLink('');
        setCopyMessage('');
        refreshMembers();
      } catch {
        setError('Chưa xác nhận được việc thu hồi lời mời.');
      } finally {
        setLoading(false);
      }
    }
  };

  const handleRemove = async (id: string) => {
    if (confirm('Bạn có chắc muốn xóa thành viên này khỏi tổ chức?')) {
      setLoading(true);
      const res = await removeMemberAction(id);
      setLoading(false);
      if (res.success) {
        refreshMembers();
      } else {
        alert(res.error || 'Lỗi khi xóa thành viên');
      }
    }
  };

  async function handleMemberStatus(id: string, isSuspended: boolean) {
    if (!isSuspended && !window.confirm('Tạm ngưng tài khoản này? Thành viên sẽ mất quyền truy cập trung tâm.')) return;
    setLoading(true);
    setError('');
    try {
      const result = await (isSuspended ? reactivateMemberAction(id) : suspendMemberAction(id));
      if (result.success) refreshMembers();
      else setError(result.error || 'Không cập nhật được trạng thái tài khoản.');
    } catch {
      setError('Chưa xác nhận được trạng thái tài khoản.');
    } finally {
      setLoading(false);
    }
  }

  const handleOpenRoleModal = (member: any) => {
    if (isAdminOrOwner && member.id !== currentUserId) {
      if (currentUserRole === 'admin' && member.role === 'owner') return;
      const customTitle = member.custom_role_title || 
        (member.permissions?.find((p: string) => typeof p === 'string' && p.startsWith('title:'))?.replace('title:', '')) || '';
      
      setSelectedMember({ 
        id: member.id, 
        role: member.role, 
        customRoleTitle: customTitle,
        permissions: member.permissions || [],
        name: member.profiles?.name || 'Thành viên' 
      });
      setIsRoleModalOpen(true);
      setRoleChangeError('');
    }
  };

  const handleRoleSave = async (newRole: OrganizationRole, customTitle?: string) => {
    if (!selectedMember) return;
    setRoleChangeLoading(true);
    setRoleChangeError('');
    try {
      const res = await changeRoleAction(selectedMember.id, newRole, customTitle);
      if (res.success) {
        setIsRoleModalOpen(false);
        setSelectedMember(null);
        refreshMembers();
      } else {
        setRoleChangeError(res.error || 'Không đổi được vai trò.');
      }
    } catch {
      setRoleChangeError('Không xác nhận được việc đổi vai trò. Hãy tải lại trang để kiểm tra.');
    } finally {
      setRoleChangeLoading(false);
    }
  };

  // KPI Calculations
  const totalMembersCount = members.length;
  const adminCount = members.filter((m: any) => m.role === 'owner' || m.role === 'admin').length;
  const coachCount = members.filter((m: any) => m.role === 'head_coach' || m.role === 'assistant_coach').length;
  const invitationsCount = invitations.length;

  // Filter & Search Logic
  const filteredMembers = useMemo(() => {
    return members.filter((m: any) => {
      // Role tab filter
      if (filterRole === 'admins' && !(m.role === 'owner' || m.role === 'admin')) return false;
      if (filterRole === 'coaches' && !(m.role === 'head_coach' || m.role === 'assistant_coach')) return false;
      if (filterRole === 'invitations') return false;

      // Search term
      if (searchTerm.trim()) {
        const term = searchTerm.toLowerCase();
        const name = (m.profiles?.name || '').toLowerCase();
        const mail = (m.profiles?.email || '').toLowerCase();
        return name.includes(term) || mail.includes(term);
      }
      return true;
    });
  }, [members, filterRole, searchTerm]);

  const filteredInvitations = useMemo(() => {
    if (filterRole === 'admins' || filterRole === 'coaches') return [];
    return invitations.filter((inv: any) => {
      if (searchTerm.trim()) {
        const term = searchTerm.toLowerCase();
        return (inv.email || '').toLowerCase().includes(term);
      }
      return true;
    });
  }, [invitations, filterRole, searchTerm]);

  return (
    <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 'var(--space-6)' }}>
      {/* 1. PAGE HEADER */}
      <PageHeader 
        title="Đội ngũ"
        description="Quản lý thành viên, vai trò và lời mời tham gia trung tâm"
        primaryAction={isAdminOrOwner && !isInviting ? (
          <Button 
            onClick={() => { setError(''); setIsInviting(true); }}
            leftIcon={<span className="material-icons-round">person_add</span>}
            style={{ borderRadius: 'var(--radius-full)', boxShadow: 'var(--shadow-teal-glow)' }}
          >
            Mời thành viên
          </Button>
        ) : undefined}
      />

      {/* 2. SUB NAVIGATION TABS */}
      <SettingsNavTabs />
      {!isInviting && error && <p className="text-danger" role="alert">{error}</p>}
      {invitationLink && (
        <Card>
          <CardContent className="flex-col gap-3">
            <p role="status">{copyMessage}</p>
            <Input label="Liên kết lời mời" value={invitationLink} readOnly onFocus={event => event.currentTarget.select()} />
            <Button type="button" variant="outline" onClick={() => copyInvitationLink(invitationLink)}>Sao chép liên kết</Button>
          </CardContent>
        </Card>
      )}

      {/* 3. OVERVIEW KPI GRID (4 CÂN ĐỐI) */}
      <div className={styles.overviewCard}>
        <div className={styles.overviewHeader}>
          <div className={styles.overviewTitle}>
            <span className="material-icons-round" style={{ fontSize: '18px', color: 'var(--primary)' }}>manage_accounts</span>
            TỔNG QUAN ĐỘI NGŨ THÀNH VIÊN
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 500 }}>
            Cập nhật theo phân quyền thực tế
          </div>
        </div>
        <div className={styles.overviewGrid}>
          {/* Card 1: Tổng thành viên */}
          <div className={`${styles.kpiItem} ${styles.kpiPrimary}`}>
            <div className={styles.kpiLabel}><div className={styles.kpiDot}></div> Tổng thành viên</div>
            <div className={styles.kpiValue}>{totalMembersCount}</div>
            <div className={styles.kpiCaption}>Tài khoản đang hoạt động</div>
            <span className={`material-icons-round ${styles.kpiWatermark}`} style={{ color: 'var(--primary)' }}>groups</span>
          </div>

          {/* Card 2: Quản trị viên */}
          <div className={`${styles.kpiItem} ${styles.kpiSuccess}`}>
            <div className={styles.kpiLabel}><div className={styles.kpiDot}></div> Quản trị viên</div>
            <div className={styles.kpiValue}>{adminCount}</div>
            <div className={styles.kpiCaption}>Chủ sở hữu & Admin</div>
            <span className={`material-icons-round ${styles.kpiWatermark}`} style={{ color: 'var(--success)' }}>admin_panel_settings</span>
          </div>

          {/* Card 3: Huấn luyện viên */}
          <div className={`${styles.kpiItem} ${styles.kpiInfo}`}>
            <div className={styles.kpiLabel}><div className={styles.kpiDot}></div> Huấn luyện viên</div>
            <div className={styles.kpiValue}>{coachCount}</div>
            <div className={styles.kpiCaption}>HLV Trưởng & Trợ giảng</div>
            <span className={`material-icons-round ${styles.kpiWatermark}`} style={{ color: 'var(--info)' }}>sports_martial_arts</span>
          </div>

          {/* Card 4: Lời mời đang chờ */}
          <div className={`${styles.kpiItem} ${styles.kpiWarning}`}>
            <div className={styles.kpiLabel}><div className={styles.kpiDot}></div> Lời mời đang chờ</div>
            <div className={styles.kpiValue}>{invitationsCount}</div>
            <div className={styles.kpiCaption}>Chờ người dùng đồng ý</div>
            <span className={`material-icons-round ${styles.kpiWatermark}`} style={{ color: 'var(--warning)' }}>mail</span>
          </div>
        </div>
      </div>

      {/* FORM GỬI LỜI MỜI THÀNH VIÊN */}
      {isInviting && (
        <Card style={{ 
          background: 'var(--surface)', 
          border: '1px solid var(--border-light)', 
          borderRadius: 'var(--radius-2xl)', 
          overflow: 'hidden' 
        }}>
          <CardHeader style={{ padding: '18px 24px', borderBottom: '1px solid var(--border-light)', background: 'var(--surface-hover)' }}>
            <CardTitle style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '1rem', fontWeight: 700 }}>
              <span className="material-icons-round" style={{ color: 'var(--primary)', fontSize: '20px' }}>person_add</span>
              Tạo lời mời thành viên
            </CardTitle>
          </CardHeader>
          <CardContent style={{ padding: '24px' }}>
            {error && (
              <div style={{
                color: 'var(--danger)',
                background: 'var(--danger-bg)',
                padding: '12px 16px',
                borderRadius: 'var(--radius-lg)',
                fontSize: '0.875rem',
                marginBottom: '16px',
                display: 'flex',
                alignItems: 'center',
                gap: '8px'
              }}>
                <span className="material-icons-round" style={{ fontSize: '18px' }}>error</span>
                {error}
              </div>
            )}
            <form onSubmit={handleInvite} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px' }}>
                <Input 
                  label="Địa chỉ Email người được mời *"
                  type="email" 
                  value={email} 
                  onChange={e => setEmail(e.target.value)} 
                  placeholder="name@example.com"
                  required 
                />
                <Select 
                  label="Vai trò"
                  value={role} 
                  onChange={(e) => setRole(e.target.value)}
                  options={[
                    { value: 'assistant_coach', label: 'Huấn luyện viên Phụ / Nhân viên' },
                    { value: 'head_coach', label: 'Huấn luyện viên Trưởng' },
                    ...(currentUserRole === 'owner' ? [{ value: 'admin', label: 'Quản trị viên' }] : []),
                    ...assignableRoles.map(item => ({ value: `custom:${item.id}`, label: item.name })),
                  ]}
                />
                {!inviteRole && <Input
                  label="Chức danh tùy chỉnh (Tùy chọn)"
                  type="text" 
                  value={inviteCustomTitle} 
                  onChange={e => setInviteCustomTitle(e.target.value)} 
                  placeholder="VD: Quản lý cơ sở, Lễ tân & CSKH, Trợ giảng..."
                />}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', paddingTop: '8px' }}>
                <Button 
                  type="button" 
                  variant="outline" 
                  onClick={() => setIsInviting(false)} 
                  disabled={loading}
                >
                  Hủy bỏ
                </Button>
                <Button 
                  type="submit" 
                  isLoading={loading} 
                  variant="primary"
                  leftIcon={<span className="material-icons-round">send</span>}
                  style={{ borderRadius: 'var(--radius-full)' }}
                >
                  Tạo lời mời
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* 4. TOOLBAR & FILTER GROUP */}
      <div className={styles.toolbar}>
        <div className={styles.searchWrapper}>
          <span className={`material-icons-round ${styles.searchIcon}`}>search</span>
          <input 
            type="text" 
            className={styles.searchInput} 
            placeholder="Tìm theo tên thành viên hoặc email..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
          {searchTerm && (
            <button 
              type="button" 
              className={styles.searchClearBtn}
              onClick={() => setSearchTerm('')}
              title="Xóa tìm kiếm"
            >
              <span className="material-icons-round" style={{ fontSize: '18px' }}>close</span>
            </button>
          )}
        </div>

        <div className={styles.filterGroup}>
          <button
            type="button"
            className={`${styles.filterPill} ${filterRole === 'all' ? styles.filterPillActive : ''}`}
            onClick={() => setFilterRole('all')}
          >
            Tất cả <span className={styles.filterPillCount}>{totalMembersCount + invitationsCount}</span>
          </button>
          <button
            type="button"
            className={`${styles.filterPill} ${filterRole === 'admins' ? styles.filterPillActive : ''}`}
            onClick={() => setFilterRole('admins')}
          >
            Quản trị viên <span className={styles.filterPillCount}>{adminCount}</span>
          </button>
          <button
            type="button"
            className={`${styles.filterPill} ${filterRole === 'coaches' ? styles.filterPillActive : ''}`}
            onClick={() => setFilterRole('coaches')}
          >
            Huấn luyện viên <span className={styles.filterPillCount}>{coachCount}</span>
          </button>
          <button
            type="button"
            className={`${styles.filterPill} ${filterRole === 'invitations' ? styles.filterPillActive : ''}`}
            onClick={() => setFilterRole('invitations')}
          >
            Lời mời chờ <span className={styles.filterPillCount}>{invitationsCount}</span>
          </button>
        </div>
      </div>

      {/* 5. MEMBERS & INVITATIONS LIST */}
      {filteredMembers.length === 0 && filteredInvitations.length === 0 ? (
        <EmptyState 
          title="Không tìm thấy thành viên" 
          description={searchTerm ? `Không có thành viên nào khớp với từ khóa "${searchTerm}".` : "Chưa có thành viên nào trong danh sách."} 
          icon="groups"
          action={searchTerm ? (
            <Button variant="outline" size="sm" onClick={() => setSearchTerm('')}>
              Xóa tìm kiếm
            </Button>
          ) : undefined}
        />
      ) : (
        <div className={localStyles.membersList}>
          {/* List Column Header (desktop/tablet) */}
          <div className={localStyles.listHeader}>
            <div>Thành viên</div>
            <div>Vai trò</div>
            <div>Trạng thái</div>
            <div className={localStyles.actionsHeading}>Thao tác</div>
          </div>

          {/* Active Members */}
          {filteredMembers.map((m: any) => {
            const memberName = m.profiles?.name || 'Thành viên';
            const memberEmail = m.profiles?.email || 'Chưa cập nhật email';
            const initialLetter = memberName[0]?.toUpperCase() || 'U';
            const isSelf = m.id === currentUserId;
            const isOwner = m.role === 'owner';
            const isSuspended = m.status === 'suspended';

            return (
              <div key={m.id} className={localStyles.memberCard}>
                {/* 1. Member Info: Avatar + Name + Email */}
                <div className={localStyles.colMember}>
                  <div 
                    className={localStyles.memberAvatar}
                    style={{
                      background: isOwner ? 'rgba(255, 107, 53, 0.12)' : 'var(--primary-light)',
                      color: isOwner ? 'var(--accent-energy)' : 'var(--primary)'
                    }}
                  >
                    {initialLetter}
                  </div>
                  <div className={localStyles.memberInfo}>
                    <div className={localStyles.memberNameRow}>
                      <span className={localStyles.memberName}>
                        {memberName}
                      </span>
                      {isSelf && (
                        <Badge variant="info">Bạn</Badge>
                      )}
                    </div>
                    <div className={localStyles.memberEmail}>
                      {memberEmail}
                    </div>
                  </div>
                </div>

                {/* 2. Role Column */}
                <div className={localStyles.colRole}>
                  <RoleBadge 
                    role={m.role} 
                    customTitle={m.custom_role_title || (m.permissions?.find((p: string) => typeof p === 'string' && p.startsWith('title:'))?.replace('title:', ''))} 
                  />
                </div>

                {/* 3. Status Column */}
                <div className={localStyles.colStatus}>
                  <Badge variant={isSuspended ? 'warning' : 'success'}>{isSuspended ? 'Tạm ngưng' : 'Hoạt động'}</Badge>
                </div>

                {/* 4. Actions Column */}
                <div className={localStyles.colActions} role="group" aria-label={`Thao tác cho ${memberName}`}>
                  {isAdminOrOwner && !isSelf && !(currentUserRole === 'admin' && isOwner) && (
                    <>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className={`${localStyles.actionButton} ${localStyles.primaryAction}`}
                        onClick={() => handleOpenRoleModal(m)}
                        disabled={loading}
                        leftIcon={<span className={`material-icons-round ${localStyles.actionIcon}`}>edit</span>}
                      >
                        Đổi vai trò
                      </Button>
                      {!isOwner && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className={`${localStyles.actionButton} ${localStyles.statusAction}`}
                          disabled={loading}
                          onClick={() => handleMemberStatus(m.id, isSuspended)}
                          leftIcon={<span className={`material-icons-round ${localStyles.actionIcon}`}>{isSuspended ? 'play_arrow' : 'pause_circle_outline'}</span>}
                        >
                          {isSuspended ? 'Kích hoạt lại' : 'Tạm ngưng'}
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className={`${localStyles.actionButton} ${localStyles.dangerAction}`}
                        onClick={() => handleRemove(m.id)}
                        disabled={loading}
                        leftIcon={<span className={`material-icons-round ${localStyles.actionIcon}`}>delete_outline</span>}
                      >
                        Xóa
                      </Button>
                    </>
                  )}
                  {isSelf && (
                    <span className={localStyles.selfLabel}>
                      Tài khoản của bạn
                    </span>
                  )}
                </div>
              </div>
            );
          })}

          {/* Pending Invitations */}
          {filteredInvitations.map((inv: any) => (
            <div key={inv.id} className={localStyles.invitationCard}>
              {/* 1. Member Info: Email + Note */}
              <div className={localStyles.colMember}>
                <div 
                  className={localStyles.memberAvatar}
                  style={{
                    background: 'rgba(255, 179, 0, 0.12)',
                    color: 'var(--warning)'
                  }}
                >
                  <span className="material-icons-round" style={{ fontSize: '20px' }}>mail_outline</span>
                </div>
                <div className={localStyles.memberInfo}>
                  <div className={localStyles.memberName}>
                    {inv.email}
                  </div>
                  <div className={localStyles.memberEmail}>
                    Đã tạo lời mời · Chờ người dùng chấp nhận
                  </div>
                </div>
              </div>

              {/* 2. Role Column */}
              <div className={localStyles.colRole}>
                <RoleBadge 
                  role={inv.role} 
                  customTitle={inv.custom_role_title || (inv.permissions?.find((p: string) => typeof p === 'string' && p.startsWith('title:'))?.replace('title:', ''))} 
                />
              </div>

              {/* 3. Status Column */}
              <div className={localStyles.colStatus}>
                <Badge variant="warning">Chờ chấp thuận</Badge>
              </div>

              {/* 4. Actions Column */}
              <div className={localStyles.colActions} role="group" aria-label={`Thao tác cho lời mời ${inv.email}`}>
                {isAdminOrOwner && (
                  <>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className={`${localStyles.actionButton} ${localStyles.primaryAction}`}
                      disabled={loading}
                      onClick={() => copyInvitationLink(new URL(`/invite/${inv.id}`, window.location.origin).href)}
                      leftIcon={<span className={`material-icons-round ${localStyles.actionIcon}`}>content_copy</span>}
                    >
                      Sao chép
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className={`${localStyles.actionButton} ${localStyles.dangerAction}`}
                      onClick={() => handleRevoke(inv.id)}
                      disabled={loading}
                      aria-label="Thu hồi lời mời"
                      leftIcon={<span className={`material-icons-round ${localStyles.actionIcon}`}>cancel</span>}
                    >
                      Thu hồi
                    </Button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* MODAL THAY ĐỔI VAI TRÒ */}
      {selectedMember && (
        <ChangeRoleModal
          isOpen={isRoleModalOpen}
          onClose={() => setIsRoleModalOpen(false)}
          currentRole={selectedMember.role}
          currentCustomTitle={selectedMember.customRoleTitle}
          memberName={selectedMember.name}
          canAssignAdmin={currentUserRole === 'owner'}
          availableRoles={assignableRoles.map(item => ({ code: item.code, name: item.name, baseRole: item.base_role, description: item.description }))}
          error={roleChangeError}
          onSave={handleRoleSave}
          isLoading={roleChangeLoading}
        />
      )}
    </div>
  );
}
