'use client';

import React, { useState, useEffect, useTransition, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Modal } from './Modal';
import { Button } from './Button';
import { Badge } from './Badge';
import { Input } from './Input';
import { useCoachQuickProfile } from '@/hooks/useCoachQuickProfile';
import { useDashboardContext } from '@/app/(dashboard)/DashboardProvider';
import {
  inviteMemberAction,
  revokeInvitationAction,
  updateCoachFullProfileAction,
  uploadAdminCoachAvatarAction,
} from '@/app/(dashboard)/coaches/actions';
import { useQueryClient } from '@tanstack/react-query';
import styles from './CoachQuickProfileModal.module.css';

interface CoachAccountActions {
  isSuspended: boolean;
  canChangeRole: boolean;
  canSuspendOrRemove: boolean;
  disabled?: boolean;
  onOpenChangeRole: () => void;
  onToggleSuspend: () => void;
  onRemove: () => void;
}

interface CoachQuickProfileModalProps {
  coachId: string | null;
  isOpen: boolean;
  onClose: () => void;
  accountActions?: CoachAccountActions;
}

const roleLabels: Record<string, string> = {
  owner: 'Chủ tổ chức',
  admin: 'Quản trị viên',
  head_coach: 'HLV trưởng',
  assistant_coach: 'HLV phụ'
};

const statusLabels: Record<string, string> = {
  active: 'Đang hoạt động',
  suspended: 'Đã tạm ngưng',
  inactive: 'Không hoạt động'
};

export function CoachQuickProfileModal({ coachId, isOpen, onClose, accountActions }: CoachQuickProfileModalProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { context } = useDashboardContext();
  const organizationId = context?.organization?.id;
  const currentUserRole = context?.membership?.role;
  const isAdminOrOwner = currentUserRole === 'admin' || currentUserRole === 'owner';

  const { data, isLoading, isError, refetch } = useCoachQuickProfile(organizationId, coachId);
  
  const [isPending, startTransition] = useTransition();
  const [editMode, setEditMode] = useState(false);
  const [formData, setFormData] = useState({
    name: '',
    nickname: '',
    email: '',
    phone: '',
    cccd: '',
    photo_url: ''
  });
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Avatar upload & Facebook-style menu/lightbox states
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [isAvatarMenuOpen, setIsAvatarMenuOpen] = useState(false);
  const [isAvatarLightboxOpen, setIsAvatarLightboxOpen] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const avatarMenuRef = useRef<HTMLDivElement>(null);

  // Link & invite email states (for placeholder coaches without auth account yet)
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteBusy, setInviteBusy] = useState(false);
  const [generatedInviteUrl, setGeneratedInviteUrl] = useState('');
  const [inviteNotice, setInviteNotice] = useState('');

  // Sync data to form when editMode opens
  useEffect(() => {
    if (isOpen && data?.coach && !editMode) {
      const cleanEmail = data.coach.email && data.coach.email !== '-' && !data.coach.email.endsWith('@yoogi.invalid')
        ? data.coach.email
        : '';
      setFormData({
        name: data.coach.originalName !== '-' ? data.coach.originalName : '',
        nickname: data.coach.nickname || '',
        email: cleanEmail,
        phone: data.coach.phone !== '-' ? data.coach.phone : '',
        cccd: data.coach.cccd !== '-' ? data.coach.cccd : '',
        photo_url: data.coach.avatarUrl || ''
      });
      setAvatarPreview(data.coach.avatarUrl || null);
      setAvatarFile(null);
      setErrorMsg('');
      setSuccessMsg('');
    }
  }, [isOpen, data, editMode]);

  // Reset states on close
  useEffect(() => {
    if (!isOpen) {
      setEditMode(false);
      setErrorMsg('');
      setSuccessMsg('');
      setAvatarFile(null);
      setAvatarPreview(null);
      setIsAvatarMenuOpen(false);
      setIsAvatarLightboxOpen(false);
      setInviteEmail('');
      setGeneratedInviteUrl('');
      setInviteNotice('');
    }
  }, [isOpen]);

  // Close avatar menu on outside click / Escape
  useEffect(() => {
    if (!isAvatarMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (avatarMenuRef.current && !avatarMenuRef.current.contains(event.target as Node)) {
        setIsAvatarMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setIsAvatarMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [isAvatarMenuOpen]);

  // Close avatar lightbox on Escape without closing the modal underneath
  useEffect(() => {
    if (!isAvatarLightboxOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setIsAvatarLightboxOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [isAvatarLightboxOpen]);

  if (!isOpen) return null;

  const formatDate = (dateStr: string) => {
    return new Date(dateStr).toLocaleDateString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });
  };

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setErrorMsg('Kích thước ảnh không được vượt quá 2MB');
      return;
    }
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Vui lòng chọn file hình ảnh (jpg, png, webp)');
      return;
    }

    setErrorMsg('');
    setSuccessMsg('');

    // Edit mode: stage locally until clicking "Lưu thay đổi".
    if (editMode) {
      setAvatarFile(file);
      const reader = new FileReader();
      reader.onloadend = () => {
        setAvatarPreview(reader.result as string);
      };
      reader.readAsDataURL(file);
      return;
    }

    // View mode: upload & save immediately (Facebook-style quick update).
    if (!coachId || avatarBusy) return;
    setAvatarBusy(true);
    try {
      const fd = new FormData();
      fd.append('avatar', file);
      const uploadRes = await uploadAdminCoachAvatarAction(coachId, fd);
      if (!uploadRes.success || !uploadRes.avatarUrl) {
        setErrorMsg(uploadRes.error || 'Lỗi khi tải ảnh lên.');
        return;
      }
      const saveRes = await updateCoachFullProfileAction(coachId, { photo_url: uploadRes.avatarUrl });
      if (!saveRes.success) {
        setErrorMsg(saveRes.error || 'Không lưu được ảnh đại diện.');
        return;
      }
      setAvatarPreview(uploadRes.avatarUrl);
      setFormData(prev => ({ ...prev, photo_url: uploadRes.avatarUrl! }));
      setSuccessMsg('Đã cập nhật ảnh đại diện.');
      void queryClient.invalidateQueries({ queryKey: ['coach_quick_profile'] });
      void queryClient.invalidateQueries({ queryKey: ['coaches'] });
      await refetch();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Lỗi khi cập nhật ảnh đại diện.');
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleRemoveAvatar = async () => {
    setIsAvatarMenuOpen(false);
    if (editMode) {
      setAvatarPreview(null);
      setAvatarFile(null);
      setFormData(prev => ({ ...prev, photo_url: '' }));
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    if (!coachId || avatarBusy) return;
    setErrorMsg('');
    setSuccessMsg('');
    setAvatarBusy(true);
    try {
      const saveRes = await updateCoachFullProfileAction(coachId, { photo_url: '' });
      if (!saveRes.success) {
        setErrorMsg(saveRes.error || 'Không xóa được ảnh đại diện.');
        return;
      }
      setAvatarPreview(null);
      setAvatarFile(null);
      setFormData(prev => ({ ...prev, photo_url: '' }));
      setSuccessMsg('Đã gỡ ảnh đại diện.');
      void queryClient.invalidateQueries({ queryKey: ['coach_quick_profile'] });
      void queryClient.invalidateQueries({ queryKey: ['coaches'] });
      await refetch();
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleAvatarTrigger = () => {
    if (avatarBusy || isPending) return;
    if (isAdminOrOwner) {
      setIsAvatarMenuOpen(prev => !prev);
      return;
    }
    if (avatarPreview) {
      setIsAvatarLightboxOpen(true);
    }
  };

  const handleSave = () => {
    if (!coachId) return;
    setErrorMsg('');
    setSuccessMsg('');
    
    startTransition(async () => {
      try {
        let finalPhotoUrl = formData.photo_url;

        // 1. Upload avatar if changed
        if (avatarFile) {
          const formDataUpload = new FormData();
          formDataUpload.append('avatar', avatarFile);
          const uploadRes = await uploadAdminCoachAvatarAction(coachId, formDataUpload);
          if (uploadRes.success && uploadRes.avatarUrl) {
            finalPhotoUrl = uploadRes.avatarUrl;
          } else {
            setErrorMsg(uploadRes.error || 'Lỗi khi tải ảnh lên');
            return;
          }
        }

        // 2. Update profile (only send email when coach already has an auth login account)
        const trimmedEmail = formData.email.trim();
        const originalRealEmail = data?.coach?.email && data.coach.email !== '-' && !data.coach.email.endsWith('@yoogi.invalid')
          ? data.coach.email
          : '';
        const canUpdateAuthEmail = Boolean(data?.coach?.hasAuthAccount);
        const res = await updateCoachFullProfileAction(coachId, {
          name: formData.name,
          nickname: formData.nickname,
          ...(canUpdateAuthEmail && trimmedEmail && trimmedEmail !== originalRealEmail ? { email: trimmedEmail } : {}),
          phone: formData.phone,
          cccd: formData.cccd,
          photo_url: finalPhotoUrl
        });

        if (res.success) {
          setSuccessMsg('Đã cập nhật hồ sơ thành công.');
          queryClient.invalidateQueries({ queryKey: ['coach_quick_profile'] });
          queryClient.invalidateQueries({ queryKey: ['coaches'] });
          await refetch();
          
          setTimeout(() => {
            setEditMode(false);
            setSuccessMsg('');
          }, 1500);
        } else {
          setErrorMsg(res.error || 'Có lỗi xảy ra khi lưu thay đổi.');
        }
      } catch (err: any) {
        setErrorMsg(err.message || 'Lỗi hệ thống.');
      }
    });
  };

  const handleCancel = () => {
    setEditMode(false);
    setErrorMsg('');
    setSuccessMsg('');
    setAvatarFile(null);
    if (data?.coach) {
      setAvatarPreview(data.coach.avatarUrl || null);
      const cleanEmail = data.coach.email && data.coach.email !== '-' && !data.coach.email.endsWith('@yoogi.invalid')
        ? data.coach.email
        : '';
      setFormData({
        name: data.coach.originalName !== '-' ? data.coach.originalName : '',
        nickname: data.coach.nickname || '',
        email: cleanEmail,
        phone: data.coach.phone !== '-' ? data.coach.phone : '',
        cccd: data.coach.cccd !== '-' ? data.coach.cccd : '',
        photo_url: data.coach.avatarUrl || ''
      });
    }
  };

  const copyInviteLink = async (link: string) => {
    setGeneratedInviteUrl(link);
    try {
      await navigator.clipboard.writeText(link);
      setInviteNotice('Đã sao chép liên kết mời.');
    } catch {
      setInviteNotice('Chọn và sao chép liên kết bên dưới.');
    }
  };

  const handleLinkAndInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!coachId || !data?.coach || inviteBusy) return;
    const trimmed = inviteEmail.trim().toLowerCase();
    if (!trimmed) {
      setErrorMsg('Vui lòng nhập email của HLV.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setInviteNotice('');
    setInviteBusy(true);
    try {
      const inviteRole = data.coach.role === 'head_coach' ? 'head_coach' : 'assistant_coach';
      const res = await inviteMemberAction(trimmed, inviteRole, undefined, undefined, coachId);
      if (res.success && res.invitationUrl) {
        setInviteEmail('');
        await copyInviteLink(res.invitationUrl);
        setSuccessMsg('Đã tạo lời mời liên kết với hồ sơ HLV này.');
        void queryClient.invalidateQueries({ queryKey: ['coach_quick_profile'] });
        void queryClient.invalidateQueries({ queryKey: ['coaches'] });
        await refetch();
        router.refresh();
      } else {
        setErrorMsg(res.error || 'Không tạo được lời mời.');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Lỗi hệ thống khi tạo lời mời.');
    } finally {
      setInviteBusy(false);
    }
  };

  const handleRevokePendingInvite = async (invitationId: string, email: string) => {
    if (inviteBusy || !window.confirm(`Thu hồi lời mời gửi tới "${email}"?`)) return;
    setErrorMsg('');
    setSuccessMsg('');
    setInviteBusy(true);
    try {
      const res = await revokeInvitationAction(invitationId);
      if (res.success) {
        setGeneratedInviteUrl('');
        setInviteNotice('');
        setSuccessMsg('Đã thu hồi lời mời.');
        void queryClient.invalidateQueries({ queryKey: ['coach_quick_profile'] });
        await refetch();
        router.refresh();
      } else {
        setErrorMsg(res.error || 'Không thu hồi được lời mời.');
      }
    } finally {
      setInviteBusy(false);
    }
  };

  const renderContent = () => {
    if (isLoading) {
      return (
        <div className="text-center p-6 text-muted">
          Đang tải thông tin...
        </div>
      );
    }

    if (isError || !data) {
      return (
        <div className="text-center p-6">
          <p className="text-danger">Không thể tải thông tin HLV.</p>
          <p className="text-secondary mt-2">Vui lòng thử lại.</p>
        </div>
      );
    }

    const currentStatus = data.coach.status;
    const currentRole = data.coach.role;
    
    // Determine status class
    let statusClass = styles.statusInactive;
    if (currentStatus === 'active') statusClass = styles.statusActive;
    if (currentStatus === 'suspended') statusClass = styles.statusSuspended;

    return (
      <div className={styles.container}>
        {errorMsg && (
          <div className={styles.errorBox}>
            <span className="material-icons-round" style={{ fontSize: 20 }}>error</span>
            <span>{errorMsg}</span>
          </div>
        )}
        
        {successMsg && (
          <div className={styles.successBox}>
            <span className="material-icons-round" style={{ fontSize: 20 }}>check_circle</span>
            <span>{successMsg}</span>
          </div>
        )}

        {/* 1. PROFILE IDENTITY (Facebook-style interactive avatar) */}
        <div className={styles.profileIdentity}>
          <div className={styles.profileInfo}>
            <div className={styles.avatarContainer} ref={avatarMenuRef}>
              <input
                type="file"
                ref={fileInputRef}
                style={{ display: 'none' }}
                accept="image/jpeg,image/png,image/webp"
                onChange={handleAvatarChange}
              />
              {isAdminOrOwner || avatarPreview ? (
                <button
                  type="button"
                  className={`${styles.avatarWrapper} ${styles.avatarInteractive}`}
                  onClick={handleAvatarTrigger}
                  disabled={avatarBusy || isPending}
                  aria-haspopup={isAdminOrOwner ? 'menu' : undefined}
                  aria-expanded={isAdminOrOwner ? isAvatarMenuOpen : undefined}
                  aria-label={isAdminOrOwner ? 'Tùy chọn ảnh đại diện' : 'Xem ảnh đại diện'}
                  title={isAdminOrOwner ? 'Bấm để xem hoặc thay đổi ảnh đại diện' : 'Xem ảnh đại diện'}
                >
                  {avatarPreview ? (
                    <img src={avatarPreview} alt="Avatar" className={styles.avatarImage} />
                  ) : (
                    <span className="material-icons-round" style={{ fontSize: 32 }}>person</span>
                  )}
                </button>
              ) : (
                <div className={styles.avatarWrapper}>
                  <span className="material-icons-round" style={{ fontSize: 32 }}>person</span>
                </div>
              )}

              {isAdminOrOwner && (
                <span className={styles.avatarCameraBadge} aria-hidden="true">
                  <span className={`material-icons-round ${styles.avatarCameraIcon}`}>
                    {avatarBusy ? 'hourglass_top' : 'photo_camera'}
                  </span>
                </span>
              )}

              {isAdminOrOwner && isAvatarMenuOpen && (
                <div className={styles.avatarMenu} role="menu">
                  {avatarPreview && (
                    <button
                      type="button"
                      role="menuitem"
                      className={styles.avatarMenuItem}
                      onClick={() => {
                        setIsAvatarMenuOpen(false);
                        setIsAvatarLightboxOpen(true);
                      }}
                    >
                      <span className={`material-icons-round ${styles.avatarMenuItemIcon}`}>visibility</span>
                      <span>Xem ảnh đại diện</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.avatarMenuItem}
                    onClick={() => {
                      setIsAvatarMenuOpen(false);
                      fileInputRef.current?.click();
                    }}
                  >
                    <span className={`material-icons-round ${styles.avatarMenuItemIcon}`}>photo_library</span>
                    <span>{avatarPreview ? 'Thay đổi ảnh' : 'Tải ảnh đại diện'}</span>
                  </button>
                  {avatarPreview && (
                    <>
                      <div className={styles.avatarMenuDivider} />
                      <button
                        type="button"
                        role="menuitem"
                        className={`${styles.avatarMenuItem} ${styles.avatarMenuDanger}`}
                        onClick={handleRemoveAvatar}
                      >
                        <span className={`material-icons-round ${styles.avatarMenuItemIcon}`}>delete_outline</span>
                        <span>Xóa ảnh</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
            
            <div className={styles.profileDetails}>
              <h3 className={styles.profileName}>
                {editMode ? (formData.name || 'Chưa có tên') : data.coach.originalName}
              </h3>
              <div className={styles.profileMeta}>
                <span className={styles.roleLabel}>{roleLabels[currentRole] || 'Chưa xác định'}</span>
                <span className={`${styles.statusIndicator} ${statusClass}`}>
                  <span className={styles.statusDot}></span>
                  {statusLabels[currentStatus] || currentStatus}
                </span>
              </div>
            </div>
          </div>
          
          {isAdminOrOwner && !editMode && (
            <div className={styles.actionWrapper}>
              <Button 
                variant="outline" 
                size="sm"
                onClick={() => setEditMode(true)}
                leftIcon={<span className="material-icons-round" style={{ fontSize: 16 }}>edit</span>}
              >
                Chỉnh sửa
              </Button>
            </div>
          )}
        </div>

        {/* 2. PERSONAL INFORMATION */}
        <div className={styles.section}>
          <div className={styles.sectionHeader}>
            <h4 className={styles.sectionTitle}>Thông tin cá nhân</h4>
            <div className={styles.sectionDivider}></div>
          </div>
          
          {editMode ? (
            <div className={styles.infoGrid}>
              <Input label="Tên HLV" value={formData.name} onChange={(e) => setFormData({ ...formData, name: e.target.value })} />
              <Input label="Tên gọi / Nickname" value={formData.nickname} onChange={(e) => setFormData({ ...formData, nickname: e.target.value })} />
              {data.coach.hasAuthAccount ? (
                <Input label="Email" type="email" value={formData.email} onChange={(e) => setFormData({ ...formData, email: e.target.value })} />
              ) : (
                <div className={styles.infoItem}>
                  <span className={styles.infoLabel}>Email đăng nhập</span>
                  <div className={styles.readonlyField} title="Chưa gắn tài khoản đăng nhập">
                    <span className={`material-icons-round ${styles.readonlyFieldIcon}`} aria-hidden="true">link_off</span>
                    <span className={styles.readonlyFieldText}>Chưa gắn email</span>
                  </div>
                </div>
              )}
              <Input label="Số điện thoại" type="tel" value={formData.phone} onChange={(e) => setFormData({ ...formData, phone: e.target.value })} />
              <Input label="CCCD / CMND" value={formData.cccd} onChange={(e) => setFormData({ ...formData, cccd: e.target.value })} />
              
              <div className={styles.infoItem}>
                <span className={styles.infoLabel}>Ngày tham gia</span>
                <div className={styles.readonlyField}>
                  {data.coach.joinedAt ? formatDate(data.coach.joinedAt) : 'Chưa cập nhật'}
                </div>
                <span className={styles.readonlyHint}>Dữ liệu hệ thống, không thể sửa.</span>
              </div>
            </div>
          ) : (
            <div className={styles.infoGrid}>
              <div className={styles.infoItem}>
                <span className={styles.infoLabel}>Email</span>
                {data.coach.email && data.coach.email !== '-' && !data.coach.email.endsWith('@yoogi.invalid') ? (
                  <span className={styles.infoValue}>{data.coach.email}</span>
                ) : (
                  <span className={styles.infoValueEmpty}>Chưa cập nhật</span>
                )}
              </div>
              <div className={styles.infoItem}>
                <span className={styles.infoLabel}>Số điện thoại</span>
                {data.coach.phone !== '-' ? (
                  <span className={styles.infoValue}>{data.coach.phone}</span>
                ) : (
                  <span className={styles.infoValueEmpty}>Chưa cập nhật</span>
                )}
              </div>
              <div className={styles.infoItem}>
                <span className={styles.infoLabel}>CCCD / CMND</span>
                {data.coach.cccd !== '-' ? (
                  <span className={styles.infoValue}>{data.coach.cccd}</span>
                ) : (
                  <span className={styles.infoValueEmpty}>Chưa cập nhật</span>
                )}
              </div>
              <div className={styles.infoItem}>
                <span className={styles.infoLabel}>Ngày tham gia</span>
                {data.coach.joinedAt ? (
                  <span className={styles.infoValue}>{formatDate(data.coach.joinedAt)}</span>
                ) : (
                  <span className={styles.infoValueEmpty}>Chưa cập nhật</span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* 3. LINK EMAIL & INVITE LOGIN (when placeholder coach has no auth account yet) */}
        {!editMode && isAdminOrOwner && !data.coach.hasAuthAccount && (
          <div className={styles.section}>
            <div className={styles.sectionHeader}>
              <h4 className={styles.sectionTitle}>Gắn email &amp; mời đăng nhập</h4>
              <div className={styles.sectionDivider}></div>
            </div>
            <div className={styles.inviteBox}>
              {data.coach.pendingInvitation ? (
                <>
                  <div className={styles.invitePendingRow}>
                    <div className={styles.invitePendingMeta}>
                      <span className={styles.infoLabel}>Đang chờ chấp nhận lời mời</span>
                      <span className={styles.invitePendingEmail}>{data.coach.pendingInvitation.email}</span>
                    </div>
                    <div className={styles.inviteActions}>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={inviteBusy}
                        onClick={() => copyInviteLink(new URL(`/invite/${data.coach.pendingInvitation!.id}`, window.location.origin).href)}
                        leftIcon={<span className="material-icons-round" style={{ fontSize: 16 }}>content_copy</span>}
                      >
                        Sao chép link
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className={styles.btnDangerOutline}
                        disabled={inviteBusy}
                        onClick={() => handleRevokePendingInvite(data.coach.pendingInvitation!.id, data.coach.pendingInvitation!.email)}
                      >
                        Thu hồi
                      </Button>
                    </div>
                  </div>
                  {generatedInviteUrl && (
                    <Input
                      label={inviteNotice || 'Liên kết lời mời'}
                      value={generatedInviteUrl}
                      readOnly
                      onFocus={(e) => e.currentTarget.select()}
                    />
                  )}
                </>
              ) : (
                <form onSubmit={handleLinkAndInvite} className={styles.inviteFormRow}>
                  <div className={styles.inviteInputWrap}>
                    <Input
                      label="Email của HLV"
                      type="email"
                      required
                      placeholder="vd: nguyenhuyhoang@gmail.com"
                      value={inviteEmail}
                      onChange={(e) => setInviteEmail(e.target.value)}
                    />
                  </div>
                  <Button
                    type="submit"
                    variant="primary"
                    isLoading={inviteBusy}
                    leftIcon={<span className="material-icons-round" style={{ fontSize: 16 }}>send</span>}
                  >
                    Tạo link mời
                  </Button>
                </form>
              )}
              <p className={styles.inviteHint}>
                Khi HLV mở link và đăng nhập đúng email này, tài khoản sẽ tự gắn vào hồ sơ hiện tại (giữ nguyên lớp học, lịch dạy và chấm công).
              </p>
            </div>
          </div>
        )}

        {/* 4. ASSIGNED CLASSES */}
        {!editMode && (
          <div className={styles.section}>
            <div className={styles.sectionHeader}>
              <h4 className={styles.sectionTitle}>Lớp đang phụ trách</h4>
              <div className={styles.sectionDivider}></div>
              {data.classes.length > 0 && (
                <Badge variant="default">{data.classes.length} LỚP</Badge>
              )}
            </div>
            
            {data.classes.length === 0 ? (
              <div className={styles.emptyState}>
                <span className="material-icons-round" style={{ fontSize: 24, opacity: 0.5 }}>event_busy</span>
                <span>HLV chưa được phân công lớp nào.</span>
              </div>
            ) : (
              <div className={styles.classList}>
                {data.classes.map((cls) => (
                  <div 
                    key={cls.id} 
                    className={styles.classCard}
                    onClick={() => {
                      onClose();
                      router.push(`/training?classId=${cls.id}`);
                    }}
                  >
                    <div className={styles.classCardHeader}>
                      <h5 className={styles.classTitle}>{cls.name}</h5>
                      <Badge variant={cls.role === 'HEAD_COACH' ? 'primary' : 'default'}>
                        {cls.role === 'HEAD_COACH' ? 'HLV TRƯỞNG' : 'HLV PHỤ'}
                      </Badge>
                    </div>
                    <div className={styles.classMetaList}>
                      <span className={styles.classMetaItem}>
                        <span className="material-icons-round" style={{ fontSize: 16 }}>location_on</span>
                        {cls.venueName}
                      </span>
                      <span className={styles.classMetaItem}>
                        <span className="material-icons-round" style={{ fontSize: 16 }}>groups</span>
                        {cls.studentCount} học viên
                      </span>
                      {cls.status !== 'active' && (
                        <span className={`${styles.classMetaItem} text-warning`}>
                          <span className="material-icons-round" style={{ fontSize: 16 }}>warning_amber</span>
                          {cls.status}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        {/* 4. ACCOUNT MANAGEMENT (Admin/Owner viewing another member) */}
        {!editMode && accountActions && (accountActions.canChangeRole || accountActions.canSuspendOrRemove) && (
          <div className={styles.section}>
            <div className={styles.sectionHeader}>
              <h4 className={styles.sectionTitle}>Quản lý tài khoản</h4>
              <div className={styles.sectionDivider}></div>
            </div>
            <div className={styles.accountActionsRow}>
              {accountActions.canChangeRole && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={accountActions.disabled || isPending}
                  onClick={accountActions.onOpenChangeRole}
                  leftIcon={<span className="material-icons-round" style={{ fontSize: 16 }}>admin_panel_settings</span>}
                >
                  Đổi vai trò
                </Button>
              )}
              {accountActions.canSuspendOrRemove && (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={accountActions.disabled || isPending}
                    onClick={accountActions.onToggleSuspend}
                    leftIcon={
                      <span className="material-icons-round" style={{ fontSize: 16 }}>
                        {accountActions.isSuspended ? 'play_arrow' : 'pause_circle_outline'}
                      </span>
                    }
                  >
                    {accountActions.isSuspended ? 'Kích hoạt lại' : 'Tạm ngưng'}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={styles.btnDangerOutline}
                    disabled={accountActions.disabled || isPending}
                    onClick={accountActions.onRemove}
                    leftIcon={<span className="material-icons-round" style={{ fontSize: 16 }}>delete_outline</span>}
                  >
                    Xóa khỏi trung tâm
                  </Button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  // We rely on Modal's own container for width and headers, 
  // ensuring styling matches other generic modals exactly.
  return (
    <>
      <Modal isOpen={isOpen} onClose={isPending || avatarBusy || isAvatarLightboxOpen ? () => {} : onClose}>
        <div className="modal-header">
          <h2>{editMode ? 'Chỉnh sửa hồ sơ HLV' : 'Hồ sơ HLV'}</h2>
          {!isPending && !avatarBusy && (
            <button type="button" onClick={onClose} className="modal-close-btn" aria-label="Close modal">
              <span className="material-icons-round" style={{ fontSize: '20px' }}>close</span>
            </button>
          )}
        </div>
        
        <div className="modal-body">
          {renderContent()}
        </div>
        
        <div className="modal-footer">
          {editMode ? (
            <>
              <Button variant="secondary" onClick={handleCancel} disabled={isPending || avatarBusy}>Hủy</Button>
              <Button variant="primary" onClick={handleSave} isLoading={isPending} disabled={isPending || avatarBusy} leftIcon={!isPending && <span className="material-icons-round" style={{ fontSize: 18 }}>save</span>}>
                Lưu thay đổi
              </Button>
            </>
          ) : (
            <Button variant="secondary" onClick={onClose} disabled={avatarBusy}>Đóng</Button>
          )}
        </div>
      </Modal>

      {isAvatarLightboxOpen && avatarPreview && typeof document !== 'undefined' && createPortal(
        <div
          className={styles.lightboxOverlay}
          role="dialog"
          aria-modal="true"
          aria-label="Xem ảnh đại diện"
          onClick={() => setIsAvatarLightboxOpen(false)}
        >
          <button
            type="button"
            className={styles.lightboxClose}
            aria-label="Đóng xem ảnh"
            onClick={() => setIsAvatarLightboxOpen(false)}
          >
            <span className="material-icons-round">close</span>
          </button>
          <img
            src={avatarPreview}
            alt={data?.coach?.originalName || 'Ảnh đại diện HLV'}
            className={styles.lightboxImage}
            onClick={(e) => e.stopPropagation()}
          />
        </div>,
        document.body,
      )}
    </>
  );
}
