import { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ChevronDown, RotateCcw } from 'lucide-react';
import {
  hslToHex, hexToHsl, hslToTokenString, parseTokenString,
  generateScale, type HSL, type ScaleKey, type SemanticColor,
} from '../theme/hsl-utils';

const SCALE_KEYS: ScaleKey[] = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900];

interface ColorScaleEditorProps {
  colorName: SemanticColor;
  label: string;
  anchor: HSL;
  overrides: Partial<Record<ScaleKey, string>>;
  theme: 'light' | 'dark';
  onAnchorChange: (hsl: HSL) => void;
  onOverrideChange: (key: ScaleKey, value: string | undefined) => void;
}

export default function ColorScaleEditor({
  colorName, label, anchor, overrides, theme,
  onAnchorChange, onOverrideChange,
}: ColorScaleEditorProps) {
  const [expanded, setExpanded] = useState(false);
  const [editingKey, setEditingKey] = useState<ScaleKey | null>(null);

  const autoScale = generateScale(anchor, theme);
  const hex = hslToHex(anchor);

  const handleHexChange = (newHex: string) => {
    onAnchorChange(hexToHsl(newHex));
  };

  const handleSliderChange = (field: keyof HSL, value: number) => {
    onAnchorChange({ ...anchor, [field]: value });
  };

  const getShadeValue = (key: ScaleKey): string => overrides[key] ?? autoScale[key];
  const getShadeHex = (key: ScaleKey): string => {
    const hsl = parseTokenString(getShadeValue(key));
    return hsl ? hslToHex(hsl) : '#888888';
  };

  const shadeLabel: Record<SemanticColor, string> = {
    primary: '主色', secondary: '副色', tertiary: '霜蓝',
    success: '成功', warning: '警告', danger: '危险',
  };

  return (
    <div className="rounded-xl border border-primary-200/20 dark:border-content2 overflow-hidden">
      <button
        onClick={() => setExpanded(!expanded)}
        className="w-full flex items-center gap-3 p-3 hover:bg-primary-50/50 dark:hover:bg-content2/30 transition-colors"
      >
        <div
          className="w-8 h-8 rounded-lg shrink-0 border border-black/10 dark:border-white/10"
          style={{ background: hex }}
        />
        <div className="flex-1 text-left">
          <div className="text-sm font-medium">{label}</div>
          <div className="text-xs text-gray-400 font-mono">
            H{Math.round(anchor.h)} S{Math.round(anchor.s)} L{Math.round(anchor.l)}
          </div>
        </div>
        <ChevronDown
          size={16}
          className={`text-gray-400 transition-transform ${expanded ? 'rotate-180' : ''}`}
        />
      </button>

      <AnimatePresence>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden"
          >
            <div className="p-3 pt-1 space-y-3 border-t border-primary-200/20 dark:border-content2">
              <div className="flex items-center gap-3">
                <input
                  type="color"
                  value={hex}
                  onChange={e => handleHexChange(e.target.value)}
                  className="w-12 h-12 rounded-lg cursor-pointer border-0 bg-transparent p-0"
                  style={{ appearance: 'none' }}
                />
                <div className="flex-1 space-y-2">
                  <Slider label="H" value={anchor.h} min={0} max={360}
                    onChange={v => handleSliderChange('h', v)}
                    trackStyle={{ background: 'linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)' }}
                  />
                  <Slider label="S" value={anchor.s} min={0} max={100}
                    onChange={v => handleSliderChange('s', v)}
                  />
                  <Slider label="L" value={anchor.l} min={5} max={95}
                    onChange={v => handleSliderChange('l', v)}
                  />
                </div>
              </div>

              <div>
                <div className="text-xs text-gray-400 mb-1.5">色阶 50–900</div>
                <div className="flex rounded-lg overflow-hidden h-8 border border-black/5 dark:border-white/5">
                  {SCALE_KEYS.map(key => {
                    const isCustom = overrides[key] !== undefined;
                    return (
                      <button
                        key={key}
                        onClick={() => setEditingKey(editingKey === key ? null : key)}
                        title={`${key}${isCustom ? ' (自定义)' : ''}`}
                        className="flex-1 relative transition-all hover:flex-[1.3]"
                        style={{ background: getShadeHex(key) }}
                      >
                        {isCustom && (
                          <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-white shadow" />
                        )}
                        {editingKey === key && (
                          <span className="absolute inset-0 ring-2 ring-white/80 rounded" />
                        )}
                      </button>
                    );
                  })}
                </div>
                <div className="flex justify-between mt-1 text-[9px] text-gray-400 font-mono">
                  <span>50</span><span>500</span><span>900</span>
                </div>
              </div>

              <AnimatePresence>
                {editingKey !== null && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    className="overflow-hidden"
                  >
                    <div className="flex items-center gap-2 p-2 rounded-lg bg-primary-50/30 dark:bg-content2/30">
                      <span className="text-xs font-mono font-bold w-8">{editingKey}</span>
                      <input
                        type="color"
                        value={getShadeHex(editingKey)}
                        onChange={e => {
                          const hsl = hexToHsl(e.target.value);
                          onOverrideChange(editingKey, hslToTokenString(hsl));
                        }}
                        className="w-8 h-8 rounded cursor-pointer border-0 bg-transparent p-0"
                        style={{ appearance: 'none' }}
                      />
                      <span className="text-xs font-mono text-gray-400 flex-1">
                        {getShadeValue(editingKey)}
                      </span>
                      {overrides[editingKey] !== undefined && (
                        <button
                          onClick={() => onOverrideChange(editingKey, undefined)}
                          className="p-1 rounded hover:bg-primary-100 dark:hover:bg-content3 text-gray-400 hover:text-primary"
                          title="重置为自动"
                        >
                          <RotateCcw size={12} />
                        </button>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Slider({ label, value, min, max, onChange, trackStyle }: {
  label: string; value: number; min: number; max: number;
  onChange: (v: number) => void; trackStyle?: React.CSSProperties;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs font-mono text-gray-400 w-3">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={e => onChange(parseFloat(e.target.value))}
        className="flex-1 h-1.5 rounded-full appearance-none cursor-pointer"
        style={{
          background: trackStyle?.background ?? `linear-gradient(to right, hsl(0,0%,${value > 50 ? 20 : 80}%), hsl(0,0%,${value > 50 ? 80 : 20}%))`,
        }}
      />
      <span className="text-xs font-mono text-gray-500 w-8 text-right">{Math.round(value)}</span>
    </div>
  );
}
