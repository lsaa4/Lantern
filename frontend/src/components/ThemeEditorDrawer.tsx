import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import toast from 'react-hot-toast';
import { X, Save, RotateCcw, Palette, Sun, Moon, Check } from 'lucide-react';
import { useSidebar } from '../shared/sidebar-context';
import { useTheme } from '../store/theme';
import { api } from '../store/api';
import { defaultTokens, type ThemeTokens } from '../theme/default-tokens';
import { applyTokens, cacheTokens, getCachedTokens } from '../theme/apply-tokens';
import {
  SEMANTIC_COLORS, type SemanticColor, type HSL, type ScaleKey,
  extractAnchors, generateScale,
} from '../theme/hsl-utils';
import ColorScaleEditor from './ColorScaleEditor';

const SCALE_KEYS: ScaleKey[] = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900];

const COLOR_LABELS: Record<SemanticColor, { zh: string; en: string }> = {
  primary: { zh: '主色', en: 'Primary' },
  secondary: { zh: '副色 (紫)', en: 'Secondary' },
  tertiary: { zh: '霜蓝', en: 'Frost Blue' },
  success: { zh: '成功', en: 'Success' },
  warning: { zh: '警告', en: 'Warning' },
  danger: { zh: '危险', en: 'Danger' },
};

type Overrides = Record<SemanticColor, Partial<Record<ScaleKey, string>>>;
type DraftAnchors = Record<SemanticColor, HSL>;

function emptyOverrides(): Overrides {
  const o = {} as Overrides;
  for (const c of SEMANTIC_COLORS) o[c] = {};
  return o;
}

function buildPreviewTokens(
  theme: 'light' | 'dark',
  themeAnchors: DraftAnchors,
  themeOverrides: Overrides,
): ThemeTokens {
  const base: ThemeTokens = { ...defaultTokens[theme] };
  for (const color of SEMANTIC_COLORS) {
    const scale = generateScale(themeAnchors[color], theme);
    for (const key of SCALE_KEYS) {
      base[`--heroui-${color}-${key}`] = themeOverrides[color]?.[key] ?? scale[key];
    }
    base[`--heroui-${color}`] = base[`--heroui-${color}-500`];
    base[`--heroui-${color}-foreground`] = '0 0% 100%';
  }
  return base;
}

function buildSaveTokens(
  anchors: { light: DraftAnchors; dark: DraftAnchors },
  overrides: { light: Overrides; dark: Overrides },
): { light: ThemeTokens; dark: ThemeTokens } {
  const result = { light: {} as ThemeTokens, dark: {} as ThemeTokens };
  for (const theme of ['light', 'dark'] as const) {
    for (const color of SEMANTIC_COLORS) {
      const scale = generateScale(anchors[theme][color], theme);
      for (const key of SCALE_KEYS) {
        result[theme][`--heroui-${color}-${key}`] = overrides[theme][color]?.[key] ?? scale[key];
      }
      result[theme][`--heroui-${color}`] = result[theme][`--heroui-${color}-500`];
      result[theme][`--heroui-${color}-foreground`] = '0 0% 100%';
    }
  }
  return result;
}

interface ThemeEditorDrawerProps {
  open: boolean;
  onClose: () => void;
  lang: 'zh' | 'en';
}

export default function ThemeEditorDrawer({ open, onClose, lang }: ThemeEditorDrawerProps) {
  const { sidebarWidth } = useSidebar();
  const { theme: appTheme } = useTheme();

  const [editingTheme, setEditingTheme] = useState<'light' | 'dark'>(appTheme);
  const [anchors, setAnchors] = useState<{ light: DraftAnchors; dark: DraftAnchors }>(() => {
    const cached = getCachedTokens();
    const tokens = cached ?? defaultTokens;
    return { light: extractAnchors(tokens.light), dark: extractAnchors(tokens.dark) };
  });
  const [overrides, setOverrides] = useState<{ light: Overrides; dark: Overrides }>({
    light: emptyOverrides(), dark: emptyOverrides(),
  });
  const [saving, setSaving] = useState(false);

  const originalRef = useRef<{ theme: 'light' | 'dark'; tokens: { light: ThemeTokens; dark: ThemeTokens } } | null>(null);

  useEffect(() => {
    if (open) {
      if (!originalRef.current) {
        const cached = getCachedTokens();
        const tokens = cached ?? defaultTokens;
        originalRef.current = { theme: appTheme, tokens };
        setEditingTheme(appTheme);
        setAnchors({ light: extractAnchors(tokens.light), dark: extractAnchors(tokens.dark) });
        setOverrides({ light: emptyOverrides(), dark: emptyOverrides() });
      }
    } else {
      originalRef.current = null;
    }
  }, [open, appTheme]);

  useEffect(() => {
    if (!open) return;
    const preview = buildPreviewTokens(editingTheme, anchors[editingTheme], overrides[editingTheme]);
    applyTokens(editingTheme, preview);
  }, [open, editingTheme, anchors, overrides]);

  const handleAnchorChange = (color: SemanticColor, hsl: HSL) => {
    setAnchors(prev => ({ ...prev, [editingTheme]: { ...prev[editingTheme], [color]: hsl } }));
  };

  const handleOverrideChange = (color: SemanticColor, key: ScaleKey, value: string | undefined) => {
    setOverrides(prev => ({
      ...prev,
      [editingTheme]: {
        ...prev[editingTheme],
        [color]: { ...prev[editingTheme][color], ...(value === undefined ? { [key]: undefined } : { [key]: value }) },
      },
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const saved = buildSaveTokens(anchors, overrides);
      await api.put('/settings', { 'ui.theme.tokens': saved });
      const merged = {
        light: { ...defaultTokens.light, ...saved.light },
        dark: { ...defaultTokens.dark, ...saved.dark },
      };
      cacheTokens(merged);
      applyTokens(appTheme, merged[appTheme]);
      originalRef.current = { theme: appTheme, tokens: merged };
      toast.success(lang === 'zh' ? '主题已保存' : 'Theme saved');
      onClose();
    } catch {
      toast.error(lang === 'zh' ? '保存失败' : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    if (originalRef.current) {
      applyTokens(originalRef.current.theme, originalRef.current.tokens[originalRef.current.theme]);
    }
    onClose();
  };

  const handleReset = async () => {
    setSaving(true);
    try {
      await api.put('/settings', { 'ui.theme.tokens': {} });
      cacheTokens(defaultTokens);
      applyTokens(appTheme, defaultTokens[appTheme]);
      originalRef.current = { theme: appTheme, tokens: defaultTokens };
      setAnchors({ light: extractAnchors(defaultTokens.light), dark: extractAnchors(defaultTokens.dark) });
      setOverrides({ light: emptyOverrides(), dark: emptyOverrides() });
      toast.success(lang === 'zh' ? '已重置为默认' : 'Reset to default');
      onClose();
    } catch {
      toast.error(lang === 'zh' ? '重置失败' : 'Reset failed');
    } finally {
      setSaving(false);
    }
  };

  const tr = (zh: string, en: string) => lang === 'zh' ? zh : en;

  return (
    <>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={handleCancel}
        className="fixed inset-0 bg-black/20 dark:bg-black/40 z-40"
      />
      <motion.aside
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ opacity: 0, transition: { duration: 0.15 } }}
        transition={{ type: 'spring', damping: 30, stiffness: 300 }}
        className="fixed top-0 bottom-0 right-0 z-50 w-full sm:w-[440px] bg-white dark:bg-content1 border-l border-primary-200/30 dark:border-content2 shadow-2xl flex flex-col"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-primary-200/20 dark:border-content2 shrink-0">
          <div className="flex items-center gap-2">
            <Palette size={18} className="text-primary" />
            <h2 className="text-sm font-bold">{tr('外观定制', 'Theme Customization')}</h2>
          </div>
          <button onClick={handleCancel} className="p-1 rounded-lg hover:bg-primary-100 dark:hover:bg-content2 text-gray-400 hover:text-primary transition-colors">
            <X size={18} />
          </button>
        </div>

        <div className="px-4 py-3 border-b border-primary-200/20 dark:border-content2 shrink-0 space-y-3">
          <div className="flex gap-2">
            <button
              onClick={() => setEditingTheme('light')}
              className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg text-sm font-medium transition-all ${
                editingTheme === 'light'
                  ? 'bg-primary-100 dark:bg-primary-900 text-primary-600 dark:text-primary'
                  : 'text-gray-500 hover:bg-primary-50 dark:hover:bg-content2'
              }`}
            >
              <Sun size={14} /> {tr('亮色', 'Light')}
            </button>
            <button
              onClick={() => setEditingTheme('dark')}
              className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg text-sm font-medium transition-all ${
                editingTheme === 'dark'
                  ? 'bg-primary-100 dark:bg-primary-900 text-primary-600 dark:text-primary'
                  : 'text-gray-500 hover:bg-primary-50 dark:hover:bg-content2'
              }`}
            >
              <Moon size={14} /> {tr('暗色', 'Dark')}
            </button>
          </div>

        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {SEMANTIC_COLORS.map(color => (
            <ColorScaleEditor
              key={color}
              colorName={color}
              label={COLOR_LABELS[color][lang]}
              anchor={anchors[editingTheme][color]}
              overrides={overrides[editingTheme][color]}
              theme={editingTheme}
              onAnchorChange={hsl => handleAnchorChange(color, hsl)}
              onOverrideChange={(key, value) => handleOverrideChange(color, key, value)}
            />
          ))}
          <p className="text-xs text-gray-400 pt-2 leading-relaxed">
            {tr(
              '调整 500 锚点自动生成色阶。点击色阶条可微调单档。保存后跨设备生效。',
              'Adjust the 500 anchor to auto-generate shades. Click a shade to fine-tune. Saved changes sync across devices.',
            )}
          </p>
        </div>

        <div className="px-4 py-3 border-t border-primary-200/20 dark:border-content2 shrink-0 flex gap-2">
          <button
            onClick={handleReset}
            disabled={saving}
            className="px-3 py-2 rounded-lg text-sm font-medium text-gray-500 hover:text-primary hover:bg-primary-50 dark:hover:bg-content2 transition-colors flex items-center gap-1.5"
          >
            <RotateCcw size={14} /> {tr('重置', 'Reset')}
          </button>
          <div className="flex-1" />
          <button
            onClick={handleCancel}
            disabled={saving}
            className="px-4 py-2 rounded-lg text-sm font-medium text-gray-600 dark:text-gray-400 hover:bg-primary-50 dark:hover:bg-content2 transition-colors"
          >
            {tr('取消', 'Cancel')}
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="px-4 py-2 rounded-lg text-sm font-bold bg-gradient-to-r from-primary-400 to-primary-600 text-white shadow-lg shadow-primary-400/30 hover:opacity-90 transition-opacity flex items-center gap-1.5 disabled:opacity-50"
          >
            {saving ? <RotateCcw size={14} className="animate-spin" /> : <Check size={14} />}
            {saving ? tr('保存中...', 'Saving...') : tr('保存', 'Save')}
          </button>
        </div>
      </motion.aside>
    </>
  );
}
