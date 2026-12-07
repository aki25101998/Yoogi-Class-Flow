"use client";

import { useState } from "react";
import { NavigationLink as Link } from '@/app/components/ui/NavigationLink';
import Sidebar from "@/app/components/Sidebar";

interface DashboardLayoutClientProps {
  children: React.ReactNode;
}

export default function DashboardLayoutClient({ children }: DashboardLayoutClientProps) {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  return (
    <>
      {/* Mobile Top Bar */}
      <div className="mobile-topbar">
        <button 
          type="button"
          className="btn-hamburger" 
          onClick={() => setIsSidebarOpen(!isSidebarOpen)}
          aria-label={isSidebarOpen ? 'Đóng menu' : 'Mở menu'}
          aria-controls="workspace-navigation"
          aria-expanded={isSidebarOpen}
        >
          <span className="material-icons-round">menu</span>
        </button>
        <div className="sidebar-logo">
          <span className="material-icons-round" style={{ fontSize: '1.2rem' }}>sports_martial_arts</span>
        </div>
        <span style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--text-main)', letterSpacing: '-0.01em' }}>Yoogi Class Flow</span>
        <Link href="/dashboard" className="mobile-today-link" onClick={() => setIsSidebarOpen(false)}>Hôm nay</Link>
      </div>

      <Sidebar 
        isSidebarOpen={isSidebarOpen} 
        setIsSidebarOpen={setIsSidebarOpen} 
      />

      {/* Main Content */}
      <main className="main-content">
        {children}
      </main>
    </>
  );
}
