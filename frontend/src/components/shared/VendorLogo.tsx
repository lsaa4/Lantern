interface VendorLogoProps {
  vendor: string;
  size?: number;
}

export default function VendorLogo({ vendor, size = 18 }: VendorLogoProps) {
  const v = (vendor || '').toLowerCase();
  const baseClass = "inline-flex items-center justify-center rounded-md flex-shrink-0";

  if (v.includes('apple'))
    return <span className={baseClass} style={{ width: size + 4, height: size + 4, background: '#333', color: '#fff', fontSize: size - 4, fontWeight: 700 }}>A</span>;
  if (v.includes('microsoft'))
    return <span className={baseClass} style={{ width: size + 4, height: size + 4, background: '#00a4ef', color: '#fff', fontSize: size - 6, fontWeight: 700 }}>⊞</span>;
  if (v.includes('xiaomi'))
    return <span className={baseClass} style={{ width: size + 4, height: size + 4, background: '#ff6900', color: '#fff', fontSize: size - 4, fontWeight: 700 }}>MI</span>;
  if (v.includes('samsung'))
    return <span className={baseClass} style={{ width: size + 4, height: size + 4, background: '#1428a0', color: '#fff', fontSize: size - 6, fontWeight: 700 }}>S</span>;
  if (v.includes('huawei'))
    return <span className={baseClass} style={{ width: size + 4, height: size + 4, background: '#cf0a2c', color: '#fff', fontSize: size - 6, fontWeight: 700 }}>H</span>;
  if (v.includes('cisco'))
    return <span className={baseClass} style={{ width: size + 4, height: size + 4, background: '#049fd9', color: '#fff', fontSize: size - 6, fontWeight: 700 }}>C</span>;
  if (v.includes('intel'))
    return <span className={baseClass} style={{ width: size + 4, height: size + 4, background: '#0071c5', color: '#fff', fontSize: size - 6, fontWeight: 700 }}>i</span>;
  if (v.includes('tp-link'))
    return <span className={baseClass} style={{ width: size + 4, height: size + 4, background: '#10b981', color: '#fff', fontSize: size - 8, fontWeight: 700 }}>TP</span>;
  if (v.includes('dell'))
    return <span className={baseClass} style={{ width: size + 4, height: size + 4, background: '#007db8', color: '#fff', fontSize: size - 8, fontWeight: 700 }}>DE</span>;
  if (v.includes('hp') || v.includes('hewlett'))
    return <span className={baseClass} style={{ width: size + 4, height: size + 4, background: '#0096d6', color: '#fff', fontSize: size - 6, fontWeight: 700 }}>HP</span>;
  if (v.includes('lenovo'))
    return <span className={baseClass} style={{ width: size + 4, height: size + 4, background: '#e2231a', color: '#fff', fontSize: size - 8, fontWeight: 700 }}>LV</span>;
  if (v.includes('ubiquiti'))
    return <span className={baseClass} style={{ width: size + 4, height: size + 4, background: '#0559c9', color: '#fff', fontSize: size - 6, fontWeight: 700 }}>U</span>;
  if (v.includes('nvidia'))
    return <span className={baseClass} style={{ width: size + 4, height: size + 4, background: '#76b900', color: '#000', fontSize: size - 8, fontWeight: 700 }}>NV</span>;
  if (v.includes('amd'))
    return <span className={baseClass} style={{ width: size + 4, height: size + 4, background: '#ed1c24', color: '#fff', fontSize: size - 8, fontWeight: 700 }}>A</span>;

  return null;
}
