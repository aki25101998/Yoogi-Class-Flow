"use client";

import { useState, useEffect } from "react";
import { NavigationLink as Link } from '@/app/components/ui/NavigationLink';
import { usePathname } from "next/navigation";
import { createClient } from "@/utils/supabase/client";
import { useDashboardContext } from "@/app/(dashboard)/DashboardProvider";
import { useQueryClient } from "@tanstack/react-query";
import { switchWorkspace } from "@/app/actions/workspace.actions";
import { canUseClassAssistant } from '@/utils/auth/class-assistant';
import { getCoachCheckinHref } from '@/utils/auth/workspace-home';
import { useOpenClassAssistant } from '@/app/components/assistant/ClassAssistant';

interface SidebarProps {
  isSidebarOpen: boolean;
  setIsSidebarOpen: (isOpen: boolean) => void;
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
  const openAssistant = useOpenClassAssistant();
  const navItems = [
    { icon: 'fact_check', label: 'Điểm danh học viên', route: '/attendance', active: pathname === '/attendance' },
    { icon: 'fingerprint', label: 'Check-in giáo viên', route: getCoachCheckinHref(context),
      active: ['/my-checkin', '/coach-attendance', '/my-attendance'].includes(pathname) },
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
          <Link href="/dashboard" onClick={() => setIsSidebarOpen(false)}
            aria-label="Trang chính Yoogi Class Flow"
            style={{ display: 'flex', alignItems: 'center', gap: '12px', color: 'inherit', textDecoration: 'none' }}>
            <div className="sidebar-logo">
              <span className="material-icons-round" style={{ fontSize: '1.2rem' }}>sports_martial_arts</span>
            </div>
            <div className="sidebar-brand" style={{ margin: 0 }}>
              YOOGI
            </div>
          </Link>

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
          {navItems.map(item => (
            <Link key={item.route} href={item.route} prefetch={false}
              className={`nav-item ${item.active ? 'active' : ''}`}
              aria-current={item.active ? 'page' : undefined}
              onClick={() => setIsSidebarOpen(false)}>
              <span className="material-icons-round" aria-hidden="true">{item.icon}</span>
              <span>{item.label}</span>
            </Link>
          ))}
          {canUseClassAssistant(context) && (
            <button type="button" className="nav-item assistant-nav-item"
              onClick={() => { setIsSidebarOpen(false); openAssistant(); }}>
              <span className="material-icons-round" aria-hidden="true">auto_awesome</span>
              <span>Trợ lý Yoogi</span>
            </button>
          )}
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
