import { useState, useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import toast from 'react-hot-toast';
import { X, Save, Upload, Trash2, Image as ImageIcon, Check, Eye } from 'lucide-react';
import { useSidebar } from '../shared/sidebar-context';
import { api } from '../store/api';

interface PersonalizationDrawerProps {
  open: boolean;
  onClose: () => void;
  lang: 'zh' | 'en';
}

const DEFAULT_OPACITY = 30;

async function compressImage(file: File, maxW = 1920, quality = 0.82): Promise<string> {
  const img = await new Promise<HTMLImageElement>((res, rej) => {
    const r = new FileReader();
    r.onload = () => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = r.result as string; };
    r.onerror = rej; r.readAsDataURL(file);
  });
  const scale = Math.min(1, maxW / img.width);
  const w = Math.round(img.width * scale);
  const h = Math.round(img.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas');
  ctx.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', quality);
}

export default function PersonalizationDrawer({ open, onClose, lang }: PersonalizationDrawerProps) {
  const { sidebarWidth } = useSidebar();
  const [bgImage, setBgImage] = useState('');
  const [bgOpacity, setBgOpacity] = useState(DEFAULT_OPACITY);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [previewStale, setPreviewStale] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const appliedRef = useRef({ image: '', opacity: DEFAULT_OPACITY });

  const tr = (zh: string, en: string) => lang === 'zh' ? zh : en;

  useEffect(() => {
    if (!open) return;
    api.get('/settings').then(({ data }) => {
      const img = data['ui.bg_image'] || '';
      const op = parseInt(data['ui.bg_opacity'] || String(DEFAULT_OPACITY));
      setBgImage(img);
      setBgOpacity(isNaN(op) ? DEFAULT_OPACITY : op);
      appliedRef.current = { image: img, opacity: isNaN(op) ? DEFAULT_OPACITY : op };
      setPreviewStale(false);
    }).catch(() => {});
  }, [open]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) { toast.error(tr('请选择图片文件', 'Please select an image')); return; }
    if (file.size > 8 * 1024 * 1024) { toast.error(tr('图片不能超过 8MB', 'Image must be under 8MB')); return; }
    setUploading(true);
    try {
      const dataUrl = await compressImage(file);
      setBgImage(dataUrl);
      setPreviewStale(true);
      toast.success(tr('图片已加载，点击应用生效', 'Image loaded, click Apply'));
    } catch {
      toast.error(tr('图片处理失败', 'Image processing failed'));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const applyToDom = (image: string, opacity: number) => {
    const root = document.getElementById('app-bg-layer');
    const overlay = document.getElementById('app-bg-overlay');
    if (image) {
      if (root) root.style.backgroundImage = `url("${image.replace(/"/g, '\\"')}")`;
      if (overlay) overlay.style.opacity = String((100 - opacity) / 100);
    } else {
      if (root) root.style.backgroundImage = '';
      if (overlay) overlay.style.opacity = '1';
    }
  };

  useEffect(() => {
    if (!open) return;
    applyToDom(bgImage, bgOpacity);
  }, [open, bgImage, bgOpacity]);

  const handleApply = async () => {
    setSaving(true);
    try {
      await api.put('/settings', { 'ui.bg_image': bgImage, 'ui.bg_opacity': String(bgOpacity) });
      applyToDom(bgImage, bgOpacity);
      appliedRef.current = { image: bgImage, opacity: bgOpacity };
      setPreviewStale(false);
      toast.success(tr('已应用', 'Applied'));
    } catch {
      toast.error(tr('应用失败', 'Apply failed'));
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    setBgImage('');
    setPreviewStale(true);
    setSaving(true);
    try {
      await api.put('/settings', { 'ui.bg_image': '', 'ui.bg_opacity': String(DEFAULT_OPACITY) });
      applyToDom('', DEFAULT_OPACITY);
      setBgOpacity(DEFAULT_OPACITY);
      appliedRef.current = { image: '', opacity: DEFAULT_OPACITY };
      setPreviewStale(false);
      toast.success(tr('已清除背景', 'Background cleared'));
    } catch {
      toast.error(tr('清除失败', 'Clear failed'));
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    applyToDom(appliedRef.current.image, appliedRef.current.opacity);
    setBgImage(appliedRef.current.image);
    setBgOpacity(appliedRef.current.opacity);
    setPreviewStale(false);
    onClose();
  };

  return (
    <>
      <motion.div
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        onClick={handleCancel}
        className="fixed inset-0 bg-black/20 dark:bg-black/40 z-40"
      />
      <motion.aside
        initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ opacity: 0, transition: { duration: 0.15 } }}
        transition={{ type: 'spring', damping: 30, stiffness: 300 }}
        className="fixed top-0 bottom-0 right-0 z-50 w-full sm:w-[440px] bg-white dark:bg-content1 border-l border-primary-200/30 dark:border-content2 shadow-2xl flex flex-col"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-primary-200/20 dark:border-content2 shrink-0">
          <div className="flex items-center gap-2">
            <ImageIcon size={18} className="text-tertiary" />
            <h2 className="text-sm font-bold">{tr('个性化', 'Personalize')}</h2>
          </div>
          <button onClick={handleCancel} className="p-1 rounded-lg hover:bg-primary-100 dark:hover:bg-content2 text-gray-400 hover:text-primary transition-colors">
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          <div>
            <h3 className="text-sm font-semibold mb-2">{tr('背景图片', 'Background Image')}</h3>
            <div
              onClick={() => fileRef.current?.click()}
              className="relative rounded-xl border-2 border-dashed border-primary-200/40 dark:border-content2 hover:border-primary dark:hover:border-primary transition-colors cursor-pointer overflow-hidden h-44 flex items-center justify-center bg-gray-50 dark:bg-content2/30"
            >
              {bgImage ? (
                <img src={bgImage} alt="bg" className="w-full h-full object-cover" />
              ) : (
                <div className="text-center text-gray-400">
                  <Upload size={28} className="mx-auto mb-2" />
                  <p className="text-xs">{tr('点击上传图片', 'Click to upload')}</p>
                  <p className="text-[10px] mt-1">JPG / PNG · {tr('最大 8MB', 'max 8MB')}</p>
                </div>
              )}
              {uploading && (
                <div className="absolute inset-0 bg-white/70 dark:bg-black/50 flex items-center justify-center">
                  <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                </div>
              )}
            </div>
            <input ref={fileRef} type="file" accept="image/*" onChange={handleFileChange} className="hidden" />
            {bgImage && (
              <button
                onClick={handleClear}
                className="mt-2 text-xs text-danger hover:underline flex items-center gap-1"
              >
                <Trash2 size={12} /> {tr('清除背景', 'Clear background')}
              </button>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-semibold">{tr('背景透明度', 'Background Opacity')}</h3>
              <span className="text-xs font-mono text-gray-500">{bgOpacity}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={bgOpacity}
              onChange={e => { setBgOpacity(parseInt(e.target.value)); setPreviewStale(true); }}
              className="w-full h-2 rounded-full appearance-none cursor-pointer"
              style={{ background: `linear-gradient(to right, var(--primary-color, #F21260) ${bgOpacity}%, #e5e7eb ${bgOpacity}%)` }}
            />
            <div className="flex justify-between mt-1 text-[10px] text-gray-400">
              <span>{tr('隐藏', 'Hidden')}</span>
              <span>{tr('完全显示', 'Full')}</span>
            </div>
            <p className="text-xs text-gray-400 mt-2 leading-relaxed">
              {tr(
                '控制背景图片的可见度。值越低图片越淡，内容区越清晰；值越高图片越突出。',
                'Controls how visible the background image is. Lower = fainter image, clearer content; higher = more prominent image.',
              )}
            </p>
          </div>

          {bgImage && (
            <div className="rounded-xl border border-primary-200/20 dark:border-content2 p-3 bg-primary-50/30 dark:bg-content2/30">
              <div className="flex items-start gap-2">
                <Eye size={14} className="text-tertiary mt-0.5 shrink-0" />
                <p className="text-xs text-gray-500 leading-relaxed">
                  {tr(
                    '当前页面已实时预览效果。点击"应用"保存到后端并跨设备生效。',
                    'Current page shows a live preview. Click Apply to save and sync across devices.',
                  )}
                </p>
              </div>
            </div>
          )}
        </div>

        <div className="px-4 py-3 border-t border-primary-200/20 dark:border-content2 shrink-0 flex gap-2">
          <div className="flex-1" />
          <button
            onClick={handleCancel}
            disabled={saving}
            className="px-4 py-2 rounded-lg text-sm font-medium text-gray-600 dark:text-gray-400 hover:bg-primary-50 dark:hover:bg-content2 transition-colors"
          >
            {tr('取消', 'Cancel')}
          </button>
          <button
            onClick={handleApply}
            disabled={saving || uploading || !previewStale}
            className="px-4 py-2 rounded-lg text-sm font-bold bg-gradient-to-r from-tertiary-400 to-tertiary-600 text-white shadow-lg shadow-tertiary-400/30 hover:opacity-90 transition-opacity flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {saving ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <Check size={14} />}
            {saving ? tr('应用中...', 'Applying...') : tr('应用', 'Apply')}
          </button>
        </div>
      </motion.aside>
    </>
  );
}
