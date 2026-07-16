import { useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';
import {
  Monitor,
  Settings,
  ChevronLeft,
  ChevronRight,
  Box,
  HardDrive,
  Server,
  ChevronDown,
  Grid3X3,
  Plus,
  Terminal,
  Puzzle,
  Tv,
} from 'lucide-react';
import { useT } from '../store/i18n';
import { SERVICE_DEFS, SERVICE_ICONS } from '../shared/service-defs';

export default function Sidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const { t } = useT();
  const location = useLocation();

  const isOnToolsRoute = location.pathname.startsWith('/tools');
  const isOnMikanRoute = location.pathname.startsWith('/mikan');
  const [toolsOpen, setToolsOpen] = useState(isOnToolsRoute);
  const [pluginsOpen, setPluginsOpen] = useState(isOnMikanRoute);

  const effectiveToolsOpen = toolsOpen || isOnToolsRoute;
  const effectivePluginsOpen = pluginsOpen || isOnMikanRoute;

  const topItems = [
    { to: '/', icon: Monitor, label: t('nav.dashboard') },
    { to: '/terminal', icon: Terminal, label: '终端' },
  ];

  const bottomItems = [
    { to: '/smb', icon: Server, label: 'SMB 远程' },
    { to: '/local-device', icon: HardDrive, label: t('nav.localDevice') || '本地设备' },
  ];

  return (
    <motion.aside
      animate={{ width: collapsed ? 64 : 240 }}
      className="h-full bg-gradient-to-b from-white/90 to-primary-50/60 dark:from-content1 dark:to-background backdrop-blur-lg border-r border-primary-200/30 dark:border-content2 flex flex-col shrink-0 overflow-hidden"
    >
      <div className="h-16 flex items-center justify-between px-4 border-b border-primary-200/20 shrink-0">
        {!collapsed && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="flex items-center gap-2"
          >
            <span className="text-lg font-bold tracking-tight bg-gradient-to-r from-primary-400 to-primary-600 bg-clip-text text-transparent">Lantern</span>
          </motion.div>
        )}
        {!collapsed && (
          <button onClick={onToggle} className="p-1 hover:bg-primary-100 dark:hover:bg-content2 rounded-lg">
            <ChevronLeft size={16} />
          </button>
        )}
        {collapsed && (
          <button onClick={onToggle} className="p-1 hover:bg-primary-100 dark:hover:bg-content2 rounded-lg mx-auto">
            <ChevronRight size={16} />
          </button>
        )}
      </div>

      <nav className="flex-1 py-3 space-y-0.5 px-2 overflow-y-auto overflow-x-hidden">
        {topItems.map(({ to, icon: Icon, label }) => (
          <NavLink
            key={to}
            to={to}
            end
            className={({ isActive }) =>
              `relative flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all ${
                isActive
                  ? 'bg-primary-400/15 text-primary-600 dark:text-primary font-medium before:content-[""] before:absolute before:left-0 before:top-1/2 before:-translate-y-1/2 before:h-6 before:w-1 before:rounded-full before:bg-primary-600 dark:before:bg-primary'
                  : 'text-gray-600 dark:text-gray-400 hover:bg-primary-100/50 dark:hover:bg-content2/50'
              }`
            }
          >
            <Icon size={20} />
            {!collapsed && <span>{label}</span>}
          </NavLink>
        ))}

        <div className="pt-2">
          {collapsed ? (
            <NavLink
              to="/tools"
              end
              className={({ isActive }) =>
                `flex items-center justify-center px-3 py-2.5 rounded-xl transition-all ${
                  isActive
                    ? 'bg-primary-400/15 text-primary-600 dark:text-primary font-medium'
                    : 'text-gray-600 dark:text-gray-400 hover:bg-primary-100/50 dark:hover:bg-content2/50'
                }`
              }
            >
              <Box size={20} />
            </NavLink>
          ) : (
            <>
              <button
                onClick={() => setToolsOpen(!toolsOpen)}
                className="flex items-center gap-3 w-full px-3 py-2.5 rounded-xl transition-all text-gray-600 dark:text-gray-400 hover:bg-primary-100/50 dark:hover:bg-content2/50"
              >
                <Box size={20} />
                <span className="flex-1 text-left text-sm font-medium">{t('nav.tools')}</span>
                <motion.span
                  animate={{ rotate: effectiveToolsOpen ? 180 : 0 }}
                  transition={{ duration: 0.2 }}
                >
                  <ChevronDown size={14} className="text-gray-400" />
                </motion.span>
              </button>

              <AnimatePresence initial={false}>
                {effectiveToolsOpen && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.2, ease: 'easeInOut' }}
                    className="overflow-hidden"
                  >
                    <NavLink
                      to="/tools"
                      end
                      className={({ isActive }) =>
                        `flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-all ml-2 ${
                          isActive
                            ? 'bg-primary-400/12 text-primary-600 dark:text-primary font-medium'
                            : 'text-gray-500 dark:text-gray-400 hover:bg-primary-100/40 dark:hover:bg-content2/40'
                        }`
                      }
                    >
                      <Grid3X3 size={16} />
                      <span>全部服务</span>
                    </NavLink>

                    {SERVICE_DEFS.map(svc => (
                      <NavLink
                        key={svc.id}
                        to={`/tools/${svc.id}`}
                        className={({ isActive }) =>
                          `flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-all ml-2 ${
                            isActive
                              ? 'bg-primary-400/12 text-primary-600 dark:text-primary font-medium'
                              : 'text-gray-500 dark:text-gray-400 hover:bg-primary-100/40 dark:hover:bg-content2/40'
                          }`
                        }
                      >
                        <span className="text-sm w-5 h-5 flex items-center justify-center flex-shrink-0">
                          {SERVICE_ICONS[svc.icon] || '🖥️'}
                        </span>
                        <span className="truncate">{svc.name}</span>
                      </NavLink>
                    ))}

                    <div className="border-t border-primary-200/20 dark:border-content2 my-1 ml-2 mr-2" />

                    <NavLink
                      to="/tools/custom"
                      className={({ isActive }) =>
                        `flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-all ml-2 ${
                          isActive
                            ? 'bg-primary-400/12 text-primary-600 dark:text-primary font-medium'
                            : 'text-gray-500 dark:text-gray-400 hover:bg-primary-100/40 dark:hover:bg-content2/40'
                        }`
                      }
                    >
                      <Plus size={16} className="flex-shrink-0" />
                      <span className="truncate">{t('custom.shortTitle') || '自定义'}</span>
                    </NavLink>
                  </motion.div>
                )}
              </AnimatePresence>
            </>
          )}
        </div>

        <div className="pt-2 border-t border-primary-200/20 dark:border-content2 mt-2">
          {bottomItems.map(({ to, icon: Icon, label }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                `relative flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all ${
                  isActive
                    ? 'bg-primary-400/15 text-primary-600 dark:text-primary font-medium before:content-[""] before:absolute before:left-0 before:top-1/2 before:-translate-y-1/2 before:h-6 before:w-1 before:rounded-full before:bg-primary-600 dark:before:bg-primary'
                    : 'text-gray-600 dark:text-gray-400 hover:bg-primary-100/50 dark:hover:bg-content2/50'
                }`
              }
            >
              <Icon size={20} />
              {!collapsed && <span>{label}</span>}
            </NavLink>
          ))}
        </div>

        {/* ── 插件 ── */}
        <div className="pt-2">
          {collapsed ? (
            <NavLink
              to="/mikan"
              className={({ isActive }) =>
                `flex items-center justify-center px-3 py-2.5 rounded-xl transition-all ${
                  isActive
                    ? 'bg-primary-400/15 text-primary-600 dark:text-primary font-medium'
                    : 'text-gray-600 dark:text-gray-400 hover:bg-primary-100/50 dark:hover:bg-content2/50'
                }`
              }
            >
              <Puzzle size={20} />
            </NavLink>
          ) : (
            <>
              <button
                onClick={() => setPluginsOpen(!pluginsOpen)}
                className="flex items-center gap-3 w-full px-3 py-2.5 rounded-xl transition-all text-gray-600 dark:text-gray-400 hover:bg-primary-100/50 dark:hover:bg-content2/50"
              >
                <Puzzle size={20} />
                <span className="flex-1 text-left text-sm font-medium">插件</span>
                <motion.span
                  animate={{ rotate: effectivePluginsOpen ? 180 : 0 }}
                  transition={{ duration: 0.2 }}
                >
                  <ChevronDown size={14} className="text-gray-400" />
                </motion.span>
              </button>

              <AnimatePresence initial={false}>
                {effectivePluginsOpen && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.2, ease: 'easeInOut' }}
                    className="overflow-hidden"
                  >
                    <NavLink
                      to="/mikan"
                      end
                      className={({ isActive }) =>
                        `flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-all ml-2 ${
                          isActive
                            ? 'bg-primary-400/12 text-primary-600 dark:text-primary font-medium'
                            : 'text-gray-500 dark:text-gray-400 hover:bg-primary-100/40 dark:hover:bg-content2/40'
                        }`
                      }
                    >
                      <Tv size={16} className="flex-shrink-0" />
                      <span className="truncate">Mikan</span>
                    </NavLink>
                  </motion.div>
                )}
              </AnimatePresence>
            </>
          )}
        </div>

        {/* Settings standalone */}
        <NavLink
          to="/settings"
          className={({ isActive }) =>
            `relative flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all mt-1 ${
              isActive
                ? 'bg-primary-400/15 text-primary-600 dark:text-primary font-medium before:content-[""] before:absolute before:left-0 before:top-1/2 before:-translate-y-1/2 before:h-6 before:w-1 before:rounded-full before:bg-primary-600 dark:before:bg-primary'
                : 'text-gray-600 dark:text-gray-400 hover:bg-primary-100/50 dark:hover:bg-content2/50'
            }`
          }
        >
          <Settings size={20} />
          {!collapsed && <span>{t('nav.settings')}</span>}
        </NavLink>
      </nav>

      {!collapsed && (
        <div className="p-4 border-t border-primary-200/20 text-xs text-gray-400 text-center shrink-0">
          Lantern V1
        </div>
      )}
    </motion.aside>
  );
}
