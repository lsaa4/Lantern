import { Chip } from '@heroui/chip';

interface SourceBadgeProps {
  source: string;
}

export default function SourceBadge({ source }: SourceBadgeProps) {
  const s = (source || 'ARP').toLowerCase();
  let label = 'ARP';
  let color: "default" | "primary" | "secondary" | "success" | "warning" | "danger" = 'default';
  if (s.includes('gateway')) { label = '网关'; color = 'warning'; }
  else if (s.includes('arp')) { label = 'ARP'; color = 'secondary'; }

  return <Chip size="sm" variant="flat" color={color} className="text-[10px] h-4">{label}</Chip>;
}
