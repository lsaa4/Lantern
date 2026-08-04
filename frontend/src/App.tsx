import { useState, useEffect, lazy, Suspense } from 'react';
import { Routes, Route } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { Button } from '@heroui/button';
import { Input } from '@heroui/input';
import { Card, CardBody } from '@heroui/card';
import { Spinner } from '@heroui/spinner';
import { Shield, Lock } from 'lucide-react';
import DefaultLayout from './layouts/default';
import Dashboard from './pages/dashboard';
import { AppStateProvider } from './store/app-state';
import { isAuthenticated, login } from './store/api';

const Settings = lazy(() => import('./pages/settings'));
const ServiceIntegrationCenter = lazy(() => import('./pages/ServiceIntegrationCenter'));
const ServiceDetailPage = lazy(() => import('./pages/ServiceDetail'));
const CustomServicesPage = lazy(() => import('./pages/CustomServicesPage'));
const LocalDevicePage = lazy(() => import('./pages/LocalDevice'));
const SmbFileManager = lazy(() => import('./pages/SmbFileManager'));
const TerminalPage = lazy(() => import('./pages/Terminal'));
const MikanPage = lazy(() => import('./pages/Mikan'));

const AUTH_TOKEN_KEY = 'lantern_auth_token';

function decodeJwtPayload(token: string): any {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  // JWT payload 是 base64url（-/_ 代替 +/），先还原再补 padding
  let base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4 !== 0) base64 += '=';
  return JSON.parse(atob(base64));
}

function getTokenExpiryMs(): number | null {
  try {
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) return null;
    const payload = decodeJwtPayload(token);
    if (!payload?.exp) return null;
    return payload.exp;
  } catch {
    return null;
  }
}

function LoginScreen({ onLogin }: { onLogin: () => void }) {
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async () => {
    if (!key.trim()) { setError('请输入验证密钥'); return; }
    setLoading(true);
    setError('');
    try {
      await login(key.trim());
      onLogin();
    } catch (err: any) {
      const status = err?.response?.status;
      if (status === 429) setError('尝试次数过多，请稍后再试');
      else if (status === 403) setError('密钥错误，请检查后重试');
      else setError('无法连接后端服务，请确认服务已启动');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen flex items-center justify-center bg-background dark:bg-background overflow-hidden">
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="blob-float absolute -top-20 -left-20 w-72 h-72 rounded-full bg-primary-400/20 blur-3xl" />
        <div className="blob-float-slow absolute top-1/3 -right-24 w-80 h-80 rounded-full bg-primary-600/15 blur-3xl" />
        <div className="blob-float absolute -bottom-24 left-1/4 w-64 h-64 rounded-full bg-tertiary/15 blur-3xl" />
      </div>
      <Card className="relative w-full max-w-md mx-4 bg-white/95 dark:bg-content1/95 backdrop-blur-xl border border-primary-200/30 dark:border-content2 shadow-2xl" radius="lg">
        <CardBody className="p-8 space-y-5">
          <div className="text-center">
            <div className="w-14 h-14 mx-auto mb-3 rounded-2xl bg-gradient-to-br from-primary-400 to-primary-600 flex items-center justify-center shadow-lg shadow-primary-400/30">
              <Shield size={28} className="text-white" />
            </div>
            <h2 className="text-xl font-bold text-primary-900 dark:text-white">Lantern</h2>
            <p className="text-xs text-gray-400 mt-1">输入登录密钥以访问管理面板（120 小时有效）</p>
            <p className="text-[11px] text-gray-400 mt-3 leading-relaxed">
              登录密钥在启动后端时显示在控制台，格式: <code className="text-[10px] bg-gray-100 dark:bg-gray-800 px-1 rounded">WN-XXXXXXXXXXXXXXXXXXXXXXXX</code>
            </p>
          </div>
          <div>
            <Input
              placeholder="验证密钥"
              value={key}
              onChange={e => { setKey(e.target.value); setError(''); }}
              onKeyDown={e => { if (e.key === 'Enter') handleSubmit(); }}
              isInvalid={!!error}
              errorMessage={error}
              size="lg"
              variant="bordered"
              radius="lg"
              isDisabled={loading}
              classNames={{
                input: 'font-mono tracking-wider text-center',
                inputWrapper: 'border-primary-200/50 dark:border-content2',
              }}
            />
          </div>
          <Button
            fullWidth
            size="lg"
            color="primary"
            onPress={handleSubmit}
            isDisabled={loading}
            startContent={loading ? <Spinner size="sm" color="white" /> : <Lock size={18} />}
            className="bg-gradient-to-r from-primary-400 to-primary-600 shadow-lg shadow-primary-400/30 text-white font-semibold"
            radius="lg"
          >
            {loading ? '验证中...' : '验证并进入'}
          </Button>
        </CardBody>
      </Card>
    </div>
  );
}

export default function App() {
  // 初始化时同步解析 token exp：已过期立即视为未登录（跳登录页）
  const [authed, setAuthed] = useState(() => {
    if (!isAuthenticated()) return false;
    const exp = getTokenExpiryMs();
    if (exp && Date.now() >= exp) {
      localStorage.removeItem(AUTH_TOKEN_KEY);
      return false;
    }
    return true;
  });

  useEffect(() => {
    setAuthed(isAuthenticated());
    const onLogout = () => setAuthed(false);
    window.addEventListener('auth:logout', onLogout);

    const checkExpiry = () => {
      const exp = getTokenExpiryMs();
      if (exp && Date.now() >= exp) {
        localStorage.removeItem(AUTH_TOKEN_KEY);
        setAuthed(false);
      }
    };
    checkExpiry();
    const interval = setInterval(checkExpiry, 60000);

    return () => {
      window.removeEventListener('auth:logout', onLogout);
      clearInterval(interval);
    };
  }, []);

  if (!authed) {
    return (
      <>
        <Toaster position="top-right" toastOptions={{
          style: { borderRadius: '12px', background: 'hsl(var(--heroui-primary-100))', color: 'hsl(var(--heroui-primary-900))' },
        }} />
        <LoginScreen onLogin={() => setAuthed(true)} />
      </>
    );
  }

  return (
    <>
      <Toaster
        position="top-right"
        toastOptions={{
          style: { borderRadius: '12px', background: 'hsl(var(--heroui-primary-100))', color: 'hsl(var(--heroui-primary-900))' },
        }}
      />
        <AppStateProvider>
        <Suspense fallback={<div className="flex items-center justify-center min-h-[60vh]"><Spinner size="lg" /></div>}>
        <Routes>
          <Route path="/" element={<DefaultLayout />}>
            <Route index element={<Dashboard />} />
            <Route path="tools" element={<ServiceIntegrationCenter />} />
            <Route path="tools/:serviceId" element={<ServiceDetailPage />} />
            <Route path="tools/custom" element={<CustomServicesPage />} />
            <Route path="settings" element={<Settings />} />
            <Route path="smb" element={<SmbFileManager />} />
            <Route path="local-device" element={<LocalDevicePage />} />
            <Route path="terminal" element={<TerminalPage />} />
            <Route path="mikan" element={<MikanPage />} />
          </Route>
        </Routes>
        </Suspense>
        </AppStateProvider>
    </>
  );
}
