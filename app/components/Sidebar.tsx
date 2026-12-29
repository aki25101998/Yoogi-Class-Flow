"use client";

import { useState, useEffect } from "react";
import { NavigationLink as Link } from '@/app/components/ui/NavigationLink';
import { usePathname } from "next/navigation";
import { createClient } from "@/utils/supabase/client";
import { useDashboardContext } from "@/app/(dashboard)/DashboardProvider";
import { useQueryClient } from "@tanstack/react-query";
import { switchWorkspace } from "@/app/actions/workspace.actions";
import { getSettingsLinks } from '@/utils/auth/settings-navigation';
import { hasWorkspacePermission } from '@/utils/auth/workspace-permissions';

const ADMIN_NAV = [
  { section: 'VẬN HÀNH', items: [
    { icon: 'people', label: 'Huấn luyện viên', route: '/coaches', permission: ['manage_coaches', 'manage_members'] },
    { icon: 'groups', label: 'Học viên', route: '/students', permission: 'manage_students' },
    { icon: 'school', label: 'Cơ sở và lớp học', route: '/training', permission: 'manage_venues' },
    { icon: 'calendar_month', label: 'Lịch dạy', submenus: [
        { label: 'Lịch', route: '/schedule', permission: 'manage_schedule' },
        { label: 'Điểm danh học viên', route: '/attendance', permission: 'manage_attendance' },
        { label: 'Ca dạy và công HLV', route: '/coach-attendance', permission: ['manage_attendance', 'manage_schedule'] }
    ]}
  ]},
  { section: 'TÀI CHÍNH', items: [
    { icon: 'payments', label: 'Bảng lương', submenus: [
        { label: 'Kỳ lương HLV', route: '/payroll/periods', permission: ['view_payroll', 'manage_payroll', 'pay_payroll'] },
        { label: 'Bảng lương theo ca', route: '/payroll', permission: 'view_payroll', exact: true },
    ] },
    { icon: 'receipt_long', label: 'Tài chính', submenus: [
        { label: 'Học phí', route: '/tuition', permission: 'manage_tuition' },
        { label: 'Sổ quỹ', route: '/finance', permission: 'manage_finance' }
    ]}
  ]}
];

const COACH_NAV = [
  { section: 'Cá nhân', items: [
    { icon: 'calendar_month', label: 'Lịch của tôi', route: '/my-schedule' },
    { icon: 'local_activity', label: 'Thu nhập', route: '/my-earnings' }
  ]}
];

interface SidebarProps {
  isSidebarOpen: boolean;
  setIsSidebarOpen: (isOpen: boolean) => void;
}

function NavItemComponent({ item, pathname, checkIsActive, setIsSidebarOpen, hasPermission }: any) {
  const hasSub = !!item.submenus;
  const isAnySubActive = hasSub && item.submenus.some((sub: any) => checkIsActive(sub.route, sub.exact));
  const isActive = hasSub ? isAnySubActive : checkIsActive(item.route, item.exact);
  
  const [isOpen, setIsOpen] = useState(isAnySubActive);
  
  useEffect(() => {
    if (isAnySubActive) {
      setIsOpen(true);
    }
  }, [isAnySubActive, pathname]);

  if (hasSub) {
    const visibleSubs = item.submenus.filter((sub: any) => !sub.permission || hasPermission(sub.permission));
    if (visibleSubs.length === 0) return null;
    
    return (
      <div className="nav-item-group" style={{ marginBottom: '2px' }}>
        <button
          type="button"
          className={`nav-item ${isAnySubActive ? 'active' : ''}`}
          onClick={() => setIsOpen(!isOpen)}
          aria-expanded={isOpen}
          style={{ cursor: 'pointer', marginBottom: 0, width: '100%', border: 'none', fontFamily: 'inherit' }}
        >
          <span className="material-icons-round">{item.icon}</span>
          <span style={{ flex: 1, textAlign: 'left' }}>{item.label}</span>
          <span className="material-icons-round" style={{ fontSize: '18px', transition: 'transform 0.2s', transform: isOpen ? 'rotate(180deg)' : 'none' }}>
            expand_more
          </span>
        </button>
        {isOpen && (
          <div className="submenu" style={{ paddingLeft: '32px', marginTop: '2px', display: 'flex', flexDirection: 'column', gap: '2px' }}>
            {visibleSubs.map((sub: any, idx: number) => {
              const isSubActive = checkIsActive(sub.route, sub.exact);
              return (
                <Link
                  key={idx}
                  href={sub.route}
                  prefetch={false}
                  className="submenu-item"
                  onClick={() => setIsSidebarOpen(false)}
                  aria-current={isSubActive ? 'page' : undefined}
                  style={{
                    display: 'block',
                    padding: '8px 14px',
                    fontSize: '13px',
                    color: isSubActive ? 'var(--primary)' : 'var(--text-secondary)',
                    fontWeight: isSubActive ? 600 : 500,
                    textDecoration: 'none',
                    borderRadius: 'var(--radius-full)',
                    background: isSubActive ? 'var(--primary-light)' : 'transparent',
                    boxShadow: isSubActive ? 'inset 0 0 0 1px rgba(20, 184, 166, 0.2)' : 'none',
                    transition: 'all 0.2s'
                  }}
                  onMouseLeave={(e) => {
                    if (!isSubActive) e.currentTarget.style.background = 'transparent';
                    if (!isSubActive) e.currentTarget.style.color = 'var(--text-secondary)';
                  }}
                  onMouseOver={(e) => {
                    if (!isSubActive) e.currentTarget.style.background = 'var(--surface-hover)';
                    if (!isSubActive) e.currentTarget.style.color = 'var(--text-main)';
                  }}
                >
                  {sub.label}
                </Link>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  if (item.permission && !hasPermission(item.permission)) return null;

  return (
    <Link 
      href={item.route} 
      prefetch={false}
      className={`nav-item ${isActive ? 'active' : ''}`}
      onClick={() => setIsSidebarOpen(false)}
      aria-current={isActive ? 'page' : undefined}
    >
      <span className="material-icons-round">{item.icon}</span>
      <span>{item.label}</span>
    </Link>
  );
}

export default function Sidebar({ isSidebarOpen, setIsSidebarOpen }: SidebarProps) {
  const pathname = usePathname();
  const { user, userData, context } = useDashboardContext();
  const queryClient = useQueryClient();
  
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [isWorkspaceDropdownOpen, setIsWorkspaceDropdownOpen] = useState(false);
  const [isSwitchingWorkspace, setIsSwitchingWorkspace] = useState(false);

  useEffect(() => {
    const storedTheme = localStorage.getItem('yoogi-theme') as "light" | "dark";
    if (storedTheme) {
      setTheme(storedTheme);
    } else if (typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark') {
      setTheme('dark');
    }
  }, []);

  const toggleTheme = () => {
    const newTheme = theme === 'light' ? 'dark' : 'light';
    setTheme(newTheme);
    localStorage.setItem('yoogi-theme', newTheme);
    if (newTheme === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
  };
  
  const role = context?.membership?.role || userData?.role;
  const isAdminOrOwner = role === 'admin' || role === 'owner';
  const managesOperations = hasWorkspacePermission(context, 'manage_schedule') || hasWorkspacePermission(context, 'manage_attendance');
  const settingsLink = getSettingsLinks(context)[0];
  const payrollCutover = context?.organization?.payroll_cutover_month;
  
  const hasPermission = (perm: string | string[]) => {
    return (Array.isArray(perm) ? perm : [perm]).some(permission => hasWorkspacePermission(context, permission));
  };

  const checkIsActive = (route?: string, exact = false) => {
    if (!route) return false;
    if (exact) {
      return pathname === route;
    }
    if (pathname === route) return true;
    if (route === '/dashboard') return !managesOperations && ['/my-checkin', '/my-attendance', '/attendance'].includes(pathname);
    if (route.startsWith('/settings')) return pathname === '/settings' || pathname.startsWith('/settings/');
    if (route === '/schedule') {
      return pathname === '/schedule';
    }
    return pathname.startsWith(`${route}/`);
  };

  const navSections = [
    { section: 'TỔNG QUAN', items: [
      { icon: 'dashboard', label: managesOperations ? 'Vận hành hôm nay' : 'Hôm nay', route: '/dashboard' },
      ...(managesOperations && context?.coach?.id && !isAdminOrOwner
        ? [{ icon: 'fingerprint', label: 'Chấm công cá nhân', route: '/my-checkin' }] : []),
    ] },
    ...(isAdminOrOwner ? [] : COACH_NAV),
    ...ADMIN_NAV.map(section => ({
      ...section,
      items: section.items.map(item => item.label === 'Bảng lương' && item.submenus && payrollCutover ? {
        ...item, submenus: item.submenus.filter(sub => sub.route !== '/payroll'),
      } : item),
    })),
    ...(settingsLink ? [{ section: 'HỆ THỐNG', items: [{ icon: 'settings', label: 'Cài đặt', route: settingsLink.route }] }] : []),
  ];

  const handleLogout = async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    window.location.href = '/login';
  };

  const displayName = context?.profile?.name || userData?.name || user?.user_metadata?.full_name || 'User';
  const customRoleTitle = (context?.membership as any)?.custom_role_title || 
    (context?.membership?.permissions?.find((p: string) => typeof p === 'string' && p.startsWith('title:'))?.replace('title:', ''));
  const displayRole = (customRoleTitle && customRoleTitle.trim())
    ? customRoleTitle.trim().toUpperCase()
    : (role === 'owner' ? 'OWNER' : role === 'admin' ? 'ADMIN' : role === 'head_coach' ? 'HEAD COACH' : 'ASSISTANT COACH');

  const isFounder = (user?.email?.toLowerCase() === 'aki251098@gmail.com') || (context?.profile?.email?.toLowerCase() === 'aki251098@gmail.com');
  const multiWorkspace = context?.allMemberships && context.allMemberships.length > 1;
  const canSwitchWorkspace = Boolean(multiWorkspace);

  return (
    <>
      <div 
        className={`sidebar-overlay ${isSidebarOpen ? 'active' : ''}`} 
        onClick={() => setIsSidebarOpen(false)}
      ></div>

      <nav id="workspace-navigation" aria-label="Điều hướng chính" className={`sidebar ${isSidebarOpen ? 'open' : ''}`}>
        <div className="sidebar-header" style={{ height: 'auto', padding: '16px 16px 20px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div className="sidebar-logo">
              <span className="material-icons-round" style={{ fontSize: '1.2rem' }}>sports_martial_arts</span>
            </div>
            <div className="sidebar-brand" style={{ margin: 0 }}>
              YOOGI
            </div>
          </div>
          
          <div style={{ position: 'relative' }}>
            <button
              onClick={() => canSwitchWorkspace && !isSwitchingWorkspace && setIsWorkspaceDropdownOpen(!isWorkspaceDropdownOpen)}
              disabled={isSwitchingWorkspace || !canSwitchWorkspace}
              style={{
                width: '100%',
                height: '40px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '0 12px',
                background: 'var(--surface-hover)',
                border: '1px solid var(--border-light)',
                borderRadius: '8px',
                cursor: canSwitchWorkspace ? (isSwitchingWorkspace ? 'wait' : 'pointer') : 'default',
                transition: 'all 0.2s ease',
                textAlign: 'left'
              }}
              onMouseEnter={(e) => {
                if (canSwitchWorkspace && !isSwitchingWorkspace) {
                  e.currentTarget.style.borderColor = 'var(--border)';
                }
              }}
              onMouseLeave={(e) => {
                if (canSwitchWorkspace && !isSwitchingWorkspace) {
                  e.currentTarget.style.borderColor = 'var(--border-light)';
                }
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', overflow: 'hidden', whiteSpace: 'nowrap', paddingRight: '8px', flex: 1 }}>
                <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-main)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {context?.organization?.name || 'Unknown'}
                </span>
                <span style={{ color: 'var(--text-muted)', margin: '0 6px', fontWeight: 600 }}>·</span>
                <span style={{ fontSize: '13px', fontWeight: 400, color: 'var(--text-secondary)', flexShrink: 0 }}>
                  {isSwitchingWorkspace ? 'Đang chuyển...' : displayRole}
                </span>
              </div>
              {canSwitchWorkspace && (
                isSwitchingWorkspace ? (
                  <span className="material-icons-round animate-spin" style={{ fontSize: '18px', color: 'var(--text-secondary)', flexShrink: 0 }}>sync</span>
                ) : (
                  <span className="material-icons-round" style={{ fontSize: '18px', color: 'var(--text-secondary)', flexShrink: 0 }}>arrow_drop_down</span>
                )
              )}
            </button>

            {isWorkspaceDropdownOpen && canSwitchWorkspace && (
              <>
                <div 
                  style={{ position: 'fixed', inset: 0, zIndex: 99 }} 
                  onClick={() => setIsWorkspaceDropdownOpen(false)}
                />
                <div style={{
                  position: 'absolute',
                  top: '100%',
                  left: 0,
                  right: 0,
                  marginTop: '4px',
                  background: 'var(--surface)',
                  border: '1px solid var(--border-light)',
                  borderRadius: '8px',
                  boxShadow: 'var(--shadow-lg)',
                  zIndex: 100,
                  maxHeight: '300px',
                  overflowY: 'auto',
                  padding: '4px'
                }}>
                  <div style={{ padding: '8px 12px', fontSize: '10px', fontWeight: 600, letterSpacing: '0.5px', textTransform: 'uppercase', color: 'var(--text-muted)' }}>
                    Chọn Workspace
                  </div>
                  {context?.allMemberships?.map((m: any) => {
                    const mRole = m.role === 'owner' ? 'OWNER' : m.role === 'admin' ? 'ADMIN' : m.role === 'head_coach' ? 'HEAD COACH' : 'ASSISTANT COACH';
                    const isActive = m.organization_id === context.organization?.id;
                    return (
                      <button
                        key={m.organization_id}
                        onClick={async () => {
                          setIsWorkspaceDropdownOpen(false);
                          if (isActive) return;
                          setIsSwitchingWorkspace(true);
                          try {
                            const res = await switchWorkspace(m.organization_id);
                            if (res?.success) {
                              queryClient.clear();
                              if (window.location.pathname === '/dashboard') {
                                window.location.reload();
                              } else {
                                window.location.href = '/dashboard';
                              }
                            } else {
                              alert(res?.error || 'Không thể chuyển đổi cơ sở.');
                              setIsSwitchingWorkspace(false);
                            }
                          } catch (e: any) {
                            console.error(e);
                            alert(e?.message || 'Lỗi hệ thống khi chuyển cơ sở.');
                            setIsSwitchingWorkspace(false);
                          }
                        }}
                        style={{
                          width: '100%',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '8px 12px',
                          background: isActive ? 'var(--primary-light)' : 'transparent',
                          border: 'none',
                          borderRadius: 'var(--radius-sm)',
                          cursor: 'pointer',
                          textAlign: 'left',
                          transition: 'background 0.2s',
                          marginBottom: '2px'
                        }}
                        onMouseEnter={(e) => {
                          if (!isActive) e.currentTarget.style.background = 'var(--surface-hover)';
                        }}
                        onMouseLeave={(e) => {
                          if (!isActive) e.currentTarget.style.background = 'transparent';
                        }}
                      >
                        <div style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden', paddingRight: '8px' }}>
                          <span style={{ 
                            fontSize: '13px', 
                            fontWeight: isActive ? 600 : 500, 
                            color: isActive ? 'var(--primary)' : 'var(--text-main)',
                            whiteSpace: 'nowrap', 
                            overflow: 'hidden', 
                            textOverflow: 'ellipsis' 
                          }}>
                            {m.organization.name}
                          </span>
                          <span style={{ fontSize: '12px', color: isActive ? 'var(--primary)' : 'var(--text-secondary)', opacity: isActive ? 0.8 : 1 }}>
                            {mRole}
                          </span>
                        </div>
                        {isActive && (
                          <span className="material-icons-round" style={{ fontSize: '16px', color: 'var(--primary)' }}>check</span>
                        )}
                      </button>
                    );
                  })}

                </div>
              </>
            )}
          </div>
        </div>

        <div className="sidebar-nav">
          {navSections.map((section, idx) => {
            const visibleItems = section.items.filter((item: any) => {
              if (item.submenus) {
                return item.submenus.some((sub: any) => !sub.permission || hasPermission(sub.permission));
              }
              return !item.permission || hasPermission(item.permission);
            });

            if (visibleItems.length === 0) return null;

            return (
              <div className="nav-section" key={idx}>
                <div className="nav-section-title">{section.section}</div>
                {visibleItems.map((item, itemIdx) => (
                  <NavItemComponent 
                    key={itemIdx} 
                    item={item} 
                    pathname={pathname} 
                    checkIsActive={checkIsActive} 
                    setIsSidebarOpen={setIsSidebarOpen} 
                    hasPermission={hasPermission} 
                  />
                ))}
              </div>
            );
          })}
        </div>

        <div className="sidebar-footer">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px', padding: '0 4px' }}>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', fontWeight: 500 }}>
              {theme === 'dark' ? 'Dark Mode' : 'Light Mode'}
            </span>
            <button 
              onClick={toggleTheme}
              style={{
                background: 'var(--surface-hover)',
                border: '1px solid var(--border-light)',
                borderRadius: 'var(--radius-md)',
                width: '32px',
                height: '32px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--text-main)',
                cursor: 'pointer',
                transition: 'all 0.2s'
              }}
              title={theme === 'dark' ? 'Chuyển sang Light Mode' : 'Chuyển sang Dark Mode'}
            >
              <span className="material-icons-round" style={{ fontSize: '1.25rem' }}>
                {theme === 'dark' ? 'light_mode' : 'dark_mode'}
              </span>
            </button>
          </div>
          
          {isFounder && (
            <Link
              href="/platform-admin"
              onClick={() => setIsSidebarOpen(false)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '8px 12px',
                marginBottom: '12px',
                borderRadius: '8px',
                background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.15) 0%, rgba(5, 150, 105, 0.15) 100%)',
                border: '1px solid rgba(16, 185, 129, 0.3)',
                color: '#10b981',
                textDecoration: 'none',
                fontSize: '12px',
                fontWeight: 700,
                transition: 'all 0.2s'
              }}
            >
              <span className="material-icons-round" style={{ fontSize: '18px' }}>admin_panel_settings</span>
              <span style={{ flex: 1 }}>Cổng Founder Admin</span>
              <span style={{ fontSize: '10px', textTransform: 'uppercase', padding: '1px 6px', background: '#10b981', color: '#fff', borderRadius: '4px' }}>
                Founder
              </span>
            </Link>
          )}

          <div className="sidebar-user">
            <Link 
              href="/profile" 
              onClick={() => setIsSidebarOpen(false)}
              className="flex items-center gap-2 flex-1 min-w-0"
              style={{ textDecoration: 'none', color: 'inherit' }}
            >
              {context?.profile?.avatar_url || userData?.avatar_url || user?.user_metadata?.avatar_url ? (
                <img 
                  src={context?.profile?.avatar_url || userData?.avatar_url || user?.user_metadata?.avatar_url} 
                  alt="Avatar" 
                  className="user-avatar" 
                  referrerPolicy="no-referrer" 
                />
              ) : (
                <div className="user-avatar-placeholder">{displayName.charAt(0).toUpperCase()}</div>
              )}
              <div className="user-info">
                <div className="user-name hover:text-primary transition-colors">{displayName}</div>
                <div className="user-role">{displayRole}</div>
              </div>
            </Link>
            <button className="btn-logout" onClick={handleLogout} title="Đăng xuất">
              <span className="material-icons-round">logout</span>
            </button>
          </div>
        </div>
      </nav>
    </>
  );
}
