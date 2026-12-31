export interface BeltTemplate {
  key: string;
  name: string;
  description: string;
  belts: string[];
}

export const BELT_TEMPLATES: BeltTemplate[] = [
  {
    key: 'taekwondo',
    name: 'Taekwondo',
    description: 'Hệ thống 19 cấp đai Taekwondo tiêu chuẩn (Cấp 10 → Cấp 1 và Đẳng 1 → Đẳng 9)',
    belts: [
      'Đai trắng 1 gạch (Cấp 10)',
      'Đai trắng 2 gạch (Cấp 9)',
      'Đai trắng 3 gạch (Cấp 8)',
      'Đai vàng (Cấp 7)',
      'Đai xanh lá (Cấp 6)',
      'Đai xanh dương (Cấp 5)',
      'Đai đỏ 1 gạch (Cấp 4)',
      'Đai đỏ 2 gạch (Cấp 3)',
      'Đai đỏ 3 gạch (Cấp 2)',
      'Đai đỏ đen (Cấp 1)',
      'Đai đen 1 đẳng',
      'Đai đen 2 đẳng',
      'Đai đen 3 đẳng',
      'Đai đen 4 đẳng',
      'Đai đen 5 đẳng',
      'Đai đen 6 đẳng',
      'Đai đen 7 đẳng',
      'Đai đen 8 đẳng',
      'Đai đen 9 đẳng',
    ],
  },
];

export function getBeltTemplate(key: string): BeltTemplate | undefined {
  return BELT_TEMPLATES.find((template) => template.key === key);
}

export interface BeltVisualStyle {
  bg: string;
  border: string;
  text: string;
  stripe: string;
  stripeCount: number;
}

export function getBeltVisualStyle(beltName: string): BeltVisualStyle {
  const lower = (beltName || '').toLowerCase();
  const stripeMatch = lower.match(/(\d+)\s*gạch/);
  const stripeCount = stripeMatch ? Math.min(3, Math.max(1, Number(stripeMatch[1]))) : 1;

  if (lower.includes('đỏ đen') || lower.includes('poom')) {
    return {
      bg: 'linear-gradient(90deg, #b91c1c 0%, #991b1b 52%, #0f172a 52%, #0f172a 100%)',
      border: '#7f1d1d',
      text: '#f8fafc',
      stripe: '#f8fafc',
      stripeCount: 1,
    };
  }
  if (lower.includes('trắng')) {
    return { bg: '#ffffff', border: '#cbd5e1', text: '#334155', stripe: '#94a3b8', stripeCount };
  }
  if (lower.includes('vàng')) {
    return { bg: '#fef08a', border: '#eab308', text: '#854d0e', stripe: '#ca8a04', stripeCount };
  }
  if (lower.includes('cam')) {
    return { bg: '#fed7aa', border: '#f97316', text: '#9a3412', stripe: '#ea580c', stripeCount };
  }
  if (lower.includes('xanh lá') || lower.includes('lục')) {
    return { bg: '#bbf7d0', border: '#22c55e', text: '#166534', stripe: '#16a34a', stripeCount };
  }
  if (lower.includes('xanh lam') || lower.includes('xanh dương') || lower.includes('lam')) {
    return { bg: '#bfdbfe', border: '#3b82f6', text: '#1e40af', stripe: '#2563eb', stripeCount };
  }
  if (lower.includes('đỏ')) {
    return { bg: '#fecaca', border: '#ef4444', text: '#991b1b', stripe: '#dc2626', stripeCount };
  }
  if (lower.includes('nâu')) {
    return { bg: '#d7ccc8', border: '#8d6e63', text: '#3e2723', stripe: '#6d4c41', stripeCount };
  }
  if (lower.includes('đen')) {
    return { bg: '#0f172a', border: '#020617', text: '#f8fafc', stripe: '#ef4444', stripeCount: 1 };
  }
  return {
    bg: 'var(--surface-hover)',
    border: 'var(--border-light)',
    text: 'var(--text-main)',
    stripe: 'var(--primary)',
    stripeCount: 1,
  };
}
