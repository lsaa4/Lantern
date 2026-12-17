import { useState, useRef, useEffect } from 'react';
import { motion } from 'motion/react';
import { Button } from '@heroui/button';
import { Input } from '@heroui/input';
import { Modal, ModalContent, ModalHeader, ModalBody } from '@heroui/modal';
import { X, Play, Pause, Loader2 } from 'lucide-react';
import { getCameraStreamUrl } from '../store/api';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  deviceIp: string;
  deviceName: string;
}

export default function CameraStreamModal({ isOpen, onClose, deviceIp, deviceName }: Props) {
  const [rtspUrl, setRtspUrl] = useState(`rtsp://${deviceIp}:554/stream`);
  const [streamUrl, setStreamUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setRtspUrl(`rtsp://${deviceIp}:554/stream`);
      setError('');
    } else {
      setStreamUrl('');
      setError('');
      setPlaying(false);
    }
  }, [isOpen, deviceIp]);

  const handleStart = () => {
    if (!rtspUrl.trim()) { setError('请输入 RTSP 地址'); return; }
    setLoading(true);
    setError('');
    const url = getCameraStreamUrl(rtspUrl.trim());
    setStreamUrl(url);
    setLoading(false);
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="2xl" radius="lg" hideCloseButton>
      <ModalContent>
        <ModalHeader className="flex items-center justify-between">
          <span className="text-sm font-semibold">摄像头预览 — {deviceName}</span>
          <button onClick={onClose} className="p-1 hover:bg-gray-100 rounded-lg"><X size={16} /></button>
        </ModalHeader>
        <ModalBody className="p-0">
          {!streamUrl ? (
            <div className="p-6 space-y-3">
              <p className="text-xs text-gray-400">输入摄像头的 RTSP 流地址</p>
              <div className="flex gap-2">
                <Input size="sm" placeholder="rtsp://192.168.1.x:554/stream" value={rtspUrl}
                  onChange={e => { setRtspUrl(e.target.value); setError(''); }}
                  className="flex-1" />
                <Button size="sm" color="primary" startContent={loading ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
                  onPress={handleStart} isDisabled={loading}>开始</Button>
              </div>
              {error && <p className="text-xs text-red-500">{error}</p>}
              <div className="flex flex-wrap gap-1.5 mt-2">
                {[
                  { label: '主流', url: `rtsp://${deviceIp}:554/stream` },
                  { label: '子流', url: `rtsp://${deviceIp}:554/sub` },
                  { label: 'H.264', url: `rtsp://${deviceIp}:554/h264` },
                  { label: '默认', url: `rtsp://${deviceIp}:554/` },
                ].map(p => (
                  <button key={p.label} onClick={() => { setRtspUrl(p.url); setError(''); }}
                    className="text-[10px] px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 text-gray-600">
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="relative bg-black aspect-video">
              <video ref={videoRef} src={streamUrl} autoPlay playsInline
                onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
                onError={() => setError('播放失败，请检查 RTSP 地址')}
                className="w-full h-full object-contain" />
              {error && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/80">
                  <div className="text-center space-y-2">
                    <p className="text-red-400 text-sm">{error}</p>
                    <Button size="sm" variant="flat" onPress={() => { setStreamUrl(''); setError(''); }}>重试</Button>
                  </div>
                </div>
              )}
              <div className="absolute bottom-3 left-0 right-0 flex justify-center gap-2">
                <button onClick={() => { const v = videoRef.current; if (v) { if (v.paused) { v.play(); setPlaying(true); } else { v.pause(); setPlaying(false); } }}}
                  className="p-2 bg-white/10 rounded-full text-white hover:bg-white/20">
                  {playing ? <Pause size={18} /> : <Play size={18} />}
                </button>
                <button onClick={() => { setStreamUrl(''); setError(''); }}
                  className="p-2 bg-white/10 rounded-full text-white hover:bg-white/20">
                  <X size={18} />
                </button>
              </div>
            </div>
          )}
        </ModalBody>
      </ModalContent>
    </Modal>
  );
}
