import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { SlidersHorizontal, X, RotateCcw, Info } from 'lucide-react';
import { getMediaInfo, type MediaInfo } from '../store/api';

interface Props {
  src: string;
  type?: string;
  title: string;
  onClose: () => void;
  filePath?: string;
  mountId?: string;
  maxWidth?: '4xl' | '5xl';
}

const FILTER_DEFAULTS = { brightness: 1, contrast: 1, saturate: 1, hue: 0 };
type Filter = { brightness: number; contrast: number; saturate: number; hue: number };

const MEDIA_ERR_MAP: Record<number, string> = {
  1: '播放被中断',
  2: '网络错误，请检查 SMB 连接是否正常',
  3: '解码失败，视频编码格式可能不受浏览器支持',
  4: '视频格式不支持，请尝试下载后本地播放',
};

function fmtBitrate(bps?: number): string {
  if (!bps || bps === 0) return '';
  if (bps >= 1000000) return `${(bps / 1000000).toFixed(1)}Mbps`;
  if (bps >= 1000) return `${(bps / 1000).toFixed(0)}kbps`;
  return `${bps}bps`;
}

function fmtTime(sec: number): string {
  if (!sec || sec <= 0) return '00:00';
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function FilterSlider({ label, value, min, max, step, onChange }: {
  label: string; value: number; min: number; max: number; step: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs text-gray-300">
        <span>{label}</span>
        <span className="font-mono">{value.toFixed(value !== Math.round(value) ? 1 : 0)}</span>
      </div>
      <input type="range" min={min} max={max} step={step} value={value}
        onChange={e => onChange(parseFloat(e.target.value))}
        className="w-full h-1 accent-blue-500 cursor-pointer" />
    </div>
  );
}

export default function NativeVideoPlayer({ src, type, title, onClose, filePath, mountId, maxWidth = '5xl' }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<MediaInfo | null>(null);
  const [infoExpanded, setInfoExpanded] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [showFilters, setShowFilters] = useState(false);
  const [filters, setFilters] = useState<Filter>(FILTER_DEFAULTS);

  // Reload video when src changes
  useEffect(() => {
    setError(null);
    if (videoRef.current) {
      videoRef.current.load();
    }
  }, [src]);

  // Fetch media info via ffprobe
  useEffect(() => {
    if (!filePath) return;
    let cancelled = false;
    setInfo(null);
    getMediaInfo(filePath, mountId).then(d => { if (!cancelled) setInfo(d); }).catch(() => {});
    return () => { cancelled = true; };
  }, [filePath, mountId]);

  // Apply CSS filters to the video element
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const f = filters;
    el.style.filter = `brightness(${f.brightness}) contrast(${f.contrast}) saturate(${f.saturate}) hue-rotate(${f.hue}deg)`;
  }, [filters]);

  const onTimeUpdate = () => {
    if (videoRef.current) setCurrentTime(videoRef.current.currentTime);
  };
  const onLoadedMeta = () => {
    if (videoRef.current) setDuration(videoRef.current.duration);
  };
  const onVideoError = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const code = e.currentTarget.error?.code;
    setError(MEDIA_ERR_MAP[code || 0] || `播放失败 (错误码: ${code})`);
  };

  const handleRetry = () => {
    setError(null);
    videoRef.current?.load();
  };

  const resetFilters = () => setFilters(FILTER_DEFAULTS);
  const set = (key: keyof Filter, val: number) => setFilters(prev => ({ ...prev, [key]: val }));
  const maxW = maxWidth === '5xl' ? 'max-w-5xl' : 'max-w-4xl';

  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/90 backdrop-blur-sm"
      onClick={onClose}
    >
      <motion.div
        initial={{ scale: 0.9 }} animate={{ scale: 1 }} exit={{ scale: 0.9 }}
        className={`relative w-full ${maxW} mx-4`}
        onClick={e => e.stopPropagation()}
      >
        <div className="absolute top-3 left-3 right-3 z-20 flex items-center justify-between pointer-events-none">
          <span className="text-sm text-white truncate max-w-[55%]">{title}</span>
          <div className="flex gap-2 pointer-events-auto">
            {filePath && (
              <button onClick={() => setInfoExpanded(!infoExpanded)}
                className="p-2 bg-white/10 rounded-full text-white hover:bg-white/20 transition-colors"
                title="媒体信息">
                <Info size={16} />
              </button>
            )}
            <button onClick={() => setShowFilters(!showFilters)}
              className="p-2 bg-white/10 rounded-full text-white hover:bg-white/20 transition-colors"
              title="调色">
              <SlidersHorizontal size={16} />
            </button>
            <button onClick={onClose}
              className="p-2 bg-white/10 rounded-full text-white hover:bg-white/20 transition-colors">
              <X size={16} />
            </button>
          </div>
        </div>

        {error && (
          <div className="mb-2 bg-red-900/50 text-red-200 p-3 rounded-lg text-sm">
            ! {error}
            <button onClick={handleRetry} className="ml-2 underline">重试</button>
          </div>
        )}

        <div className="overflow-hidden rounded-xl" style={{ maxHeight: '80vh' }}>
          <video
            ref={videoRef}
            className="w-full"
            controls
            playsInline
            preload="metadata"
            onTimeUpdate={onTimeUpdate}
            onLoadedMetadata={onLoadedMeta}
            onError={onVideoError}
          >
            <source src={src} type={type} />
          </video>
        </div>

        <AnimatePresence>
          {infoExpanded && (
            <motion.div
              initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}
              className="absolute top-14 left-3 right-3 z-10 bg-black/75 backdrop-blur rounded-xl p-3 flex items-center gap-3 flex-wrap"
            >
              <div className="flex gap-1.5 flex-1 flex-wrap">
                {(() => {
                  const v = info?.streams && !Array.isArray(info.streams) ? info.streams.video : null;
                  const vCodec = info?.videoCodec || v?.codec;
                  const vWidth = info?.width || v?.width;
                  const vHeight = info?.height || v?.height;
                  const vFps = info?.fps || v?.fps;
                  return (
                    <>
                      {vCodec && (
                        <span className="text-xs px-2 py-0.5 rounded bg-black/60 text-green-400 font-mono">
                          {String(vCodec).toUpperCase()}
                        </span>
                      )}
                      {vWidth && vHeight && (
                        <span className="text-xs px-2 py-0.5 rounded bg-black/60 text-blue-300 font-mono">
                          {vWidth}×{vHeight}
                        </span>
                      )}
                      {info?.bitrate ? (
                        <span className="text-xs px-2 py-0.5 rounded bg-black/60 text-yellow-300 font-mono">
                          {fmtBitrate(info.bitrate)}
                        </span>
                      ) : null}
                      {vFps ? (
                        <span className="text-xs px-2 py-0.5 rounded bg-black/60 text-purple-300 font-mono">
                          {vFps}fps
                        </span>
                      ) : null}
                    </>
                  );
                })()}
              </div>
              <div className="text-sm font-mono text-white whitespace-nowrap">
                {fmtTime(currentTime)} / {fmtTime(duration)}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {showFilters && (
            <motion.div
              initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}
              className="absolute top-14 right-3 z-10 w-56 bg-gray-900/95 backdrop-blur-lg rounded-xl p-3 space-y-3 border border-gray-700/50 shadow-2xl">
              <FilterSlider label="亮度" value={filters.brightness} min={0.2} max={2} step={0.05}
                onChange={v => set('brightness', v)} />
              <FilterSlider label="对比度" value={filters.contrast} min={0.2} max={2} step={0.05}
                onChange={v => set('contrast', v)} />
              <FilterSlider label="饱和度" value={filters.saturate} min={0} max={2.5} step={0.05}
                onChange={v => set('saturate', v)} />
              <FilterSlider label="色调" value={filters.hue} min={-180} max={180} step={5}
                onChange={v => set('hue', v)} />
              <button onClick={resetFilters}
                className="flex items-center gap-1 text-xs text-gray-400 hover:text-white transition-colors">
                <RotateCcw size={12} /> 重置默认
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </motion.div>
  );
}
