import { Outlet } from 'react-router-dom';
import Sidebar from '../components/sidebar';
import { useState, useMemo, useEffect } from 'react';
import { SidebarContext } from '../shared/sidebar-context';
import { api } from '../store/api';

export default function DefaultLayout() {
  const [collapsed, setCollapsed] = useState(false);
  const [bgImage, setBgImage] = useState('');
  const [bgOpacity, setBgOpacity] = useState(30);
  const sidebarWidth = collapsed ? 64 : 240;

  const ctxValue = useMemo(() => ({ collapsed, sidebarWidth }), [collapsed, sidebarWidth]);

  useEffect(() => {
    api.get('/settings').then(({ data }) => {
      setBgImage(data['ui.bg_image'] || '');
      const op = parseInt(data['ui.bg_opacity'] || '30');
      setBgOpacity(isNaN(op) ? 30 : op);
    }).catch(() => {});
  }, []);

  const overlayOpacity = (100 - bgOpacity) / 100;

  return (
    <SidebarContext.Provider value={ctxValue}>
      <div className="relative flex h-screen overflow-hidden">
        <div
          id="app-bg-layer"
          className="fixed inset-0 -z-10 bg-center bg-cover bg-fixed"
          style={{ backgroundImage: bgImage ? `url("${bgImage.replace(/"/g, '\\"')}")` : undefined }}
        />
        <div
          id="app-bg-overlay"
          className="fixed inset-0 -z-10 bg-radial-wash transition-opacity duration-300"
          style={{ opacity: bgImage ? overlayOpacity : 1 }}
        />
        <Sidebar collapsed={collapsed} onToggle={() => setCollapsed(!collapsed)} />
        <main className="flex-1 overflow-auto p-6 relative z-0">
          <Outlet />
        </main>
      </div>
    </SidebarContext.Provider>
  );
}
