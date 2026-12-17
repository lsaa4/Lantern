import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from 'react';
import { api, isAuthenticated } from './api';

type Lang = 'zh' | 'en';

const translations: Record<string, Record<string, string>> = {
  'nav.dashboard': { zh: '设备面板', en: 'Dashboard' },
  'nav.tools': { zh: '工具', en: 'Tools' },
  'nav.localDevice': { zh: '本地设备', en: 'Local Device' },
  'nav.settings': { zh: '设置', en: 'Settings' },
  'app.title': { zh: 'Lantern', en: 'Lantern' },
  'app.version': { zh: 'Lantern v1', en: 'Lantern v1' },

  'dashboard.title': { zh: '设备面板', en: 'Device Dashboard' },
  'dashboard.subtitle': { zh: '已发现 {total} 台设备，{online} 台在线', en: '{total} devices found, {online} online' },
  'dashboard.scan': { zh: '扫描局域网', en: 'Scan LAN' },
  'dashboard.scanning': { zh: '扫描中...', en: 'Scanning...' },
  'dashboard.total': { zh: '设备总数', en: 'Total Devices' },
  'dashboard.online': { zh: '在线设备', en: 'Online' },
  'dashboard.offline': { zh: '离线设备', en: 'Offline' },
  'dashboard.todayNew': { zh: '今日新发现', en: 'New Today' },
  'dashboard.unidentified': { zh: '未识别设备', en: 'Unidentified' },
  'dashboard.deviceList': { zh: '设备列表', en: 'Device List' },
  'dashboard.network': { zh: '网络概览', en: 'Network' },
  'dashboard.scanHistory': { zh: '扫描历史', en: 'Scan History' },
  'dashboard.recentActivity': { zh: '最近活跃设备', en: 'Recent Activity' },
  'dashboard.typeDist': { zh: '设备类型分布', en: 'Device Type Distribution' },
  'dashboard.osDist': { zh: '操作系统分布', en: 'OS Distribution' },
  'dashboard.noData': { zh: '暂无数据', en: 'No data' },
  'dashboard.noDevices': { zh: '暂无设备，点击扫描发现设备', en: 'No devices. Click scan to discover' },
  'dashboard.noMatch': { zh: '没有匹配的设备', en: 'No matching devices' },
  'dashboard.filtered': { zh: '已筛选 · 清除', en: 'Filtered · Clear' },
  'dashboard.localMachine': { zh: '本机', en: 'Local' },
  'dashboard.pending': { zh: '待识别', en: 'Pending' },

  'settings.title': { zh: '系统设置', en: 'System Settings' },
  'settings.subtitle': { zh: '配置扫描、识别、通知与数据管理', en: 'Configure scan, identification, notifications & data' },
  'settings.scan': { zh: '发现与扫描', en: 'Discovery & Scan' },
  'settings.identify': { zh: '识别与指纹', en: 'Identification' },
  'settings.notify': { zh: '通知与告警', en: 'Notifications' },
  'settings.ui': { zh: '界面偏好', en: 'UI Preferences' },
  'settings.data': { zh: '数据维护', en: 'Data Maintenance' },

  'ui.theme': { zh: '主题', en: 'Theme' },
  'ui.language': { zh: '语言', en: 'Language' },
  'ui.theme.light': { zh: '亮色', en: 'Light' },
  'ui.theme.dark': { zh: '暗色', en: 'Dark' },
  'ui.lang.zh': { zh: '中文', en: '中文' },
  'ui.lang.en': { zh: 'English', en: 'English' },
  'ui.refreshInterval': { zh: '自动刷新间隔（秒）', en: 'Auto-refresh interval (s)' },
  'ui.defaultColumns': { zh: '默认可见列', en: 'Default Visible Columns' },

  'save': { zh: '保存', en: 'Save' },
  'saving': { zh: '保存中...', en: 'Saving...' },
  'saved': { zh: '已保存', en: 'Saved' },
  'saveFailed': { zh: '保存失败', en: 'Save failed' },
  'scan.settings': { zh: '保存扫描设置', en: 'Save Scan Settings' },
  'identify.settings': { zh: '保存识别设置', en: 'Save Identify Settings' },
  'notify.settings': { zh: '保存通知设置', en: 'Save Notification Settings' },
  'ui.settings': { zh: '保存界面设置', en: 'Save UI Settings' },

  'col.status': { zh: '状态', en: 'Status' },
  'col.icon': { zh: '图标', en: 'Icon' },
  'col.ip': { zh: 'IP 地址', en: 'IP Address' },
  'col.mac': { zh: 'MAC 地址', en: 'MAC Address' },
  'col.hostname': { zh: '主机名', en: 'Hostname' },
  'col.type': { zh: '设备类型', en: 'Type' },
  'col.os': { zh: '操作系统', en: 'OS' },
  'col.ports': { zh: '开放端口', en: 'Open Ports' },
  'col.firstSeen': { zh: '首次发现', en: 'First Seen' },
  'col.lastSeen': { zh: '最后活跃', en: 'Last Seen' },
  'col.tags': { zh: '标签', en: 'Tags' },
  'col.actions': { zh: '操作', en: 'Actions' },

  'online': { zh: '在线', en: 'Online' },
  'offline': { zh: '离线', en: 'Offline' },

  'services.title': { zh: '自托管服务', en: 'Self-hosted Services' },
  'services.onlineCount': { zh: '{online}/{total} 在线', en: '{online}/{total} online' },
  'services.discover': { zh: '发现服务', en: 'Discover Services' },
  'services.scanning': { zh: '扫描中...', en: 'Scanning...' },
  'services.empty': { zh: '未发现自托管服务', en: 'No services discovered' },
  'services.emptyHint': { zh: '扫描在线设备以自动发现内网服务', en: 'Scan online devices to discover LAN services' },
  'services.check': { zh: '检查状态', en: 'Check Status' },
  'services.open': { zh: '打开', en: 'Open' },
  'services.discoverDone': { zh: '发现 {total} 个服务', en: 'Discovered {total} services' },
  'services.discoverFailed': { zh: '服务发现失败', en: 'Service discovery failed' },
  'services.loadFailed': { zh: '加载服务失败', en: 'Failed to load services' },
  'services.checkFailed': { zh: '状态检查失败', en: 'Status check failed' },
  'services.detailFailed': { zh: '无法获取服务详情', en: 'Failed to load service details' },
  'services.checkDone': { zh: '状态已更新', en: 'Status updated' },
  'services.checking': { zh: '检查中...', en: 'Checking...' },
  'services.host': { zh: '主机', en: 'Host' },
  'services.category': { zh: '类别', en: 'Category' },
  'services.lastCheck': { zh: '最后检查', en: 'Last Check' },
  'services.noDetail': { zh: '暂无法获取服务详情', en: 'Service details unavailable' },
  'services.noDetailHint': { zh: '该服务类型暂不支持详细统计，或服务 API 不可达', en: 'Detailed stats not available for this service type or API is unreachable' },
  'services.copy': { zh: '复制地址', en: 'Copy URL' },
  'services.copied': { zh: '已复制', en: 'Copied' },
  'services.refresh': { zh: '刷新', en: 'Refresh' },
  'services.openNewWindow': { zh: '新窗口打开', en: 'Open in new window' },
  'services.retry': { zh: '重试', en: 'Retry' },
  'services.iframeError': { zh: '无法加载页面', en: 'Cannot load page' },
  'services.iframeErrorHint': { zh: '该服务可能不允许 iframe 嵌入，或存在跨域限制', en: 'This service may not allow iframe embedding or has cross-origin restrictions' },
  'services.iframeBlocked': { zh: '该服务可能不允许 iframe 嵌入', en: 'This service may not allow iframe embedding' },
  'services.iframeSlow': { zh: '页面加载较慢或无法嵌入', en: 'Page loading slowly or cannot be embedded' },
  'services.control': { zh: '控制面板', en: 'Control Panel' },
  'services.speedLimits': { zh: '全局限速', en: 'Global Speed Limits' },
  'services.dlLimit': { zh: '下载限速 (KB/s, 0=不限)', en: 'DL Limit (KB/s, 0=unlimited)' },
  'services.ulLimit': { zh: '上传限速 (KB/s, 0=不限)', en: 'UL Limit (KB/s, 0=unlimited)' },
  'services.applyLimits': { zh: '应用限速', en: 'Apply Limits' },
  'services.limitsSet': { zh: '限速已设置', en: 'Limits applied' },
  'services.addTask': { zh: '添加下载任务', en: 'Add Download Task' },
  'services.taskAdded': { zh: '任务已添加', en: 'Task added' },
  'services.taskPaused': { zh: '已暂停', en: 'Paused' },
  'services.taskResumed': { zh: '已恢复', en: 'Resumed' },
  'services.taskDeleted': { zh: '已删除', en: 'Deleted' },
  'services.taskList': { zh: '任务列表', en: 'Task List' },
  'services.add': { zh: '添加', en: 'Add' },
  'services.adding': { zh: '添加中...', en: 'Adding...' },
  'services.dir': { zh: '下载目录', en: 'Download directory' },
  'services.centerTitle': { zh: '服务集成中心', en: 'Service Integration Center' },
  'services.searchPlaceholder': { zh: '搜索服务名称、IP、端口...', en: 'Search service name, IP, port...' },
  'services.goSettings': { zh: '进入设置', en: 'Go to Settings' },
  'services.serviceSettings': { zh: '服务设置', en: 'Service Settings' },
  'services.favorite': { zh: '收藏', en: 'Favorite' },
  'services.unfavorite': { zh: '取消收藏', en: 'Unfavorite' },
  'services.back': { zh: '返回', en: 'Back' },
  'services.loading': { zh: '加载中...', en: 'Loading...' },
  'services.fileBrowser': { zh: '文件浏览', en: 'File browser' },

  'qb.login': { zh: '登录 qBittorrent', en: 'Login to qBittorrent' },
  'qb.loginHint': { zh: '请输入 qBittorrent Web UI 的用户名和密码', en: 'Enter qBittorrent Web UI credentials' },
  'qb.loginNoAuth': { zh: '如果你的 qBittorrent 未设置认证，直接点击登录即可', en: 'If your qBittorrent has no auth, just click Login' },
  'qb.username': { zh: '用户名', en: 'Username' },
  'qb.password': { zh: '密码', en: 'Password' },
  'qb.loginBtn': { zh: '登录', en: 'Login' },
  'qb.loggingIn': { zh: '登录中...', en: 'Logging in...' },
  'qb.loginFailed': { zh: '登录失败，请检查用户名和密码', en: 'Login failed, check credentials' },
  'qb.loginBanned': { zh: 'IP 被禁止，请在 qBittorrent 设置中检查白名单', en: 'IP banned, check whitelist in qBittorrent settings' },
  'qb.connectionFailed': { zh: '无法连接 qBittorrent，请确认服务已启动', en: 'Cannot connect to qBittorrent' },
  'qb.logout': { zh: '退出登录', en: 'Logout' },
  'qb.needsAuth': { zh: '需要登录 qBittorrent', en: 'qBittorrent authentication required' },
  'qb.uploadTorrent': { zh: '上传种子文件', en: 'Upload .torrent' },
  'qb.uploadHint': { zh: '点击或拖拽 .torrent 文件到此处', en: 'Click or drag .torrent file here' },
  'qb.uploading': { zh: '上传中...', en: 'Uploading...' },
  'qb.uploadFailed': { zh: '上传失败', en: 'Upload failed' },
  'qb.uploadSuccess': { zh: '种子已添加', en: 'Torrent added' },
  'qb.colUploadSpeed': { zh: '上传速度', en: 'Upload' },
  'qb.noAuth': { zh: '免认证', en: 'No Auth' },

  'custom.title': { zh: '自定义服务', en: 'Custom Services' },
  'custom.shortTitle': { zh: '自定义', en: 'Custom' },
  'custom.subtitle': { zh: '添加和管理你自己的后端服务', en: 'Add and manage your own backend services' },
  'custom.new': { zh: '新建服务', en: 'New Service' },
  'custom.noServices': { zh: '暂无自定义服务', en: 'No custom services' },
  'custom.noServicesHint': { zh: '添加一个自定义后端服务，即可在面板中打开、探测状态和调试 API。', en: 'Add a custom backend service to open it in the panel, probe its status, and debug its API.' },
  'custom.open': { zh: '打开', en: 'Open' },
  'custom.probe': { zh: '探测', en: 'Probe' },
  'custom.probing': { zh: '探测中...', en: 'Probing...' },
  'custom.reachable': { zh: '可达', en: 'Reachable' },
  'custom.notReachable': { zh: '不可达', en: 'Not reachable' },
  'custom.apiDebug': { zh: 'API 调试', en: 'API Debug' },
  'custom.edit': { zh: '编辑', en: 'Edit' },
  'custom.delete': { zh: '删除', en: 'Delete' },
  'custom.create': { zh: '创建', en: 'Create' },
  'custom.save': { zh: '保存', en: 'Save' },
  'custom.cancel': { zh: '取消', en: 'Cancel' },
  'custom.name': { zh: '名称', en: 'Name' },
  'custom.host': { zh: '主机', en: 'Host' },
  'custom.port': { zh: '端口', en: 'Port' },
  'custom.basePath': { zh: '基础路径', en: 'Base Path' },
  'custom.apiPaths': { zh: 'API 路径 (逗号分隔)', en: 'API Paths (comma separated)' },
  'custom.apiMethods': { zh: 'API 方法', en: 'API Methods' },
  'custom.notes': { zh: '备注', en: 'Notes' },
  'custom.created': { zh: '已创建', en: 'Created' },
  'custom.updated': { zh: '已更新', en: 'Updated' },
  'custom.deleted': { zh: '已删除', en: 'Deleted' },
  'custom.deleteFailed': { zh: '删除失败', en: 'Delete failed' },
  'custom.icon': { zh: '图标', en: 'Icon' },
  'custom.color': { zh: '颜色', en: 'Color' },
  'custom.notesPlaceholder': { zh: '备注...', en: 'Notes...' },

  'apiDebug.title': { zh: 'API 调试器', en: 'API Debugger' },
  'apiDebug.send': { zh: '发送', en: 'Send' },
  'apiDebug.sending': { zh: '发送中...', en: 'Sending...' },
  'apiDebug.pathPlaceholder': { zh: '/api/endpoint', en: '/api/endpoint' },
  'apiDebug.headers': { zh: '请求头 (JSON)', en: 'Headers (JSON)' },
  'apiDebug.body': { zh: '请求体 (JSON)', en: 'Body (JSON)' },
  'apiDebug.response': { zh: '响应', en: 'Response' },
  'apiDebug.history': { zh: '历史记录', en: 'History' },
  'apiDebug.noHistory': { zh: '暂无记录', en: 'No history' },
  'apiDebug.clearHistory': { zh: '清除历史', en: 'Clear history' },
  'apiDebug.format': { zh: '格式化', en: 'Format' },
  'apiDebug.invalidPath': { zh: '路径必须以以下前缀之一开头', en: 'Path must start with one of' },

  'alist.login': { zh: '登录', en: 'Login' },
  'alist.loginRequired': { zh: '此 AList 实例需要登录', en: 'This AList instance requires login' },
  'alist.username': { zh: '用户名', en: 'Username' },
  'alist.password': { zh: '密码', en: 'Password' },
  'alist.home': { zh: '根目录', en: 'Home' },
  'alist.newFolder': { zh: '新建文件夹名称...', en: 'New folder name...' },
  'alist.folderCreated': { zh: '文件夹已创建', en: 'Folder created' },
  'alist.renamed': { zh: '已重命名', en: 'Renamed' },
  'alist.deleted': { zh: '已删除', en: 'Deleted' },
  'alist.emptyDir': { zh: '空目录', en: 'Empty directory' },
  'alist.openWeb': { zh: '打开网页', en: 'Open Web' },
  'alist.loginSuccess': { zh: '登录成功', en: 'Login successful' },
  'alist.loginFailed': { zh: '登录失败', en: 'Login failed' },
  'alist.loginSubtitle': { zh: '此 AList 实例启用了身份验证', en: 'This AList instance requires authentication' },
  'alist.loggingIn': { zh: '登录中...', en: 'Logging in...' },
  'alist.gridView': { zh: '网格视图', en: 'Grid view' },
  'alist.listView': { zh: '列表视图', en: 'List view' },
  'alist.folderCreateFailed': { zh: '创建文件夹失败', en: 'Failed to create folder' },
  'alist.renameFailed': { zh: '重命名失败', en: 'Failed to rename' },
  'alist.deleteFailed': { zh: '删除失败', en: 'Failed to delete' },
  'alist.rename': { zh: '重命名', en: 'Rename' },

  'settings.serviceMonitor': { zh: '服务监控', en: 'Service Monitor' },
  'settings.serviceMonitorDesc': { zh: '配置服务发现规则、API 密钥和监控行为', en: 'Configure service discovery rules, API keys, and monitoring behavior' },
  'settings.serviceRules': { zh: '发现规则', en: 'Discovery Rules' },
  'settings.serviceRulesDesc': { zh: '系统预置了 14 种常见自托管服务的识别规则（端口 + HTTP 指纹）。在「工具 → 服务集成中心」点击"发现服务"执行扫描。', en: '14 common self-hosted service recognition rules are pre-configured (port + HTTP fingerprint). Go to Tools → Service Center and click "Discover Services" to scan.' },
  'settings.apiKeys': { zh: 'API 密钥', en: 'API Keys' },
  'settings.apiKeysDesc': { zh: '为支持 API 的服务配置认证信息。密钥以设备+端口为键安全存储。', en: 'Configure authentication for API-enabled services. Keys are securely stored by device+port.' },
  'settings.comingSoon': { zh: '即将推出', en: 'Coming Soon' },
  'settings.pollInterval': { zh: '检测间隔', en: 'Poll Interval' },
  'settings.pollIntervalLabel': { zh: '服务状态轮询间隔（秒）', en: 'Service status poll interval (seconds)' },
  'settings.serviceAlerts': { zh: '告警规则', en: 'Alert Rules' },
  'settings.alertOffline': { zh: '服务离线通知', en: 'Service offline notification' },
  'delete': { zh: '删除', en: 'Delete' },
  'confirmDelete': { zh: '确定删除 {ip} ？', en: 'Delete {ip}?' },
  'deleted': { zh: '已删除', en: 'Deleted' },
  'scanComplete': { zh: '扫描完成！发现 {total} 台设备（{new} 台新）', en: 'Scan complete! Found {total} devices ({new} new)' },
  'scanFailed': { zh: '扫描失败', en: 'Scan failed' },
  'backendError': { zh: '无法连接后端，请确认后端已启动', en: 'Cannot connect to backend. Please ensure it is running.' },
  'backupDone': { zh: '备份完成: {filename}', en: 'Backup complete: {filename}' },
  'backupFailed': { zh: '备份失败', en: 'Backup failed' },
  'exportDone': { zh: '导出成功', en: 'Export successful' },
  'exportFailed': { zh: '导出失败', en: 'Export failed' },
  'cleanupConfirm': { zh: '确定清除 {days} 天前的活动日志？', en: 'Delete activity logs older than {days} days?' },
  'cleanupDone': { zh: '已清理，剩余 {remaining} 条记录', en: 'Cleaned up, {remaining} records remaining' },
  'cleanupFailed': { zh: '清理失败', en: 'Cleanup failed' },
  'loadFailed': { zh: '无法加载设置', en: 'Failed to load settings' },
  'logsFailed': { zh: '无法加载日志', en: 'Failed to load logs' },

};

interface I18nContextValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: 'zh',
  setLang: () => {},
  t: (key: string) => key,
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>('zh');

  useEffect(() => {
    const syncLang = () => {
      if (!isAuthenticated()) return;
      api.get('/settings')
        .then(({ data }) => {
          const saved = data['ui.language'];
          if (saved === 'en' || saved === 'zh') {
            setLangState(saved);
          }
        })
        .catch(() => {});
    };
    syncLang();
    window.addEventListener('auth:login', syncLang);
    return () => window.removeEventListener('auth:login', syncLang);
  }, []);

  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    api.put('/settings', { 'ui.language': l }).catch(() => {});
  }, []);

  const t = useCallback((key: string, vars?: Record<string, string | number>): string => {
    const entry = translations[key];
    if (!entry) return key;
    let result = entry[lang] || entry['zh'] || key;
    if (vars) {
      for (const [k, v] of Object.entries(vars)) {
        result = result.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
      }
    }
    return result;
  }, [lang]);

  return (
    <I18nContext.Provider value={{ lang, setLang, t }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useT() {
  const { t, lang, setLang } = useContext(I18nContext);
  return { t, lang, setLang };
}
