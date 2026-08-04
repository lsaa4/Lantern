import { useRef, useState, useEffect } from 'react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { formatBytes } from '../../store/aria2-api';

interface Props {
  data: { dlSpeed: number; ulSpeed: number }[];
}

export default function SpeedGraph({ data }: Props) {
  const maxRef = useRef(1);
  const [max, setMax] = useState(1);
  const allMax = data.reduce((m, d) => Math.max(m, d.dlSpeed, d.ulSpeed), 0);
  // 衰减逻辑移入 useEffect，避免渲染期修改 ref（不纯渲染）
  useEffect(() => {
    if (allMax > maxRef.current) maxRef.current = allMax;
    else maxRef.current = Math.max(1024, maxRef.current * 0.95);
    setMax(maxRef.current);
  }, [allMax]);

  return (
    <div className="h-32">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data}>
          <defs>
            <linearGradient id="dlGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#10b981" stopOpacity={0.3} />
              <stop offset="100%" stopColor="#10b981" stopOpacity={0} />
            </linearGradient>
            <linearGradient id="ulGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#3b82f6" stopOpacity={0.2} />
              <stop offset="100%" stopColor="#3b82f6" stopOpacity={0} />
            </linearGradient>
          </defs>
          <XAxis dataKey="tick" hide />
          <YAxis hide domain={[0, Math.ceil(max)]} />
          <Tooltip formatter={(val: any) => formatBytes(val) + '/s'} labelFormatter={() => ''} />
          <Area type="monotone" dataKey="dlSpeed" stroke="#10b981" fill="url(#dlGrad)" strokeWidth={1.5} />
          <Area type="monotone" dataKey="ulSpeed" stroke="#3b82f6" fill="url(#ulGrad)" strokeWidth={1.5} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
