// 维度雷达图（内联 SVG，无图表库）：同心五边形网格 + 各维度轴线 + 数据多边形
interface RadarItem {
  label: string;
  value: number;
}

export function RadarChart({ items, max = 5, size = 240 }: { items: RadarItem[]; max?: number; size?: number }) {
  const n = items.length;
  if (!n) return <p className="py-6 text-center text-xs text-slate-400">暂无评估结论</p>;
  const cx = size / 2;
  const cy = size / 2;
  const r = size / 2 - 44;
  const angle = (i: number) => -Math.PI / 2 + (i * 2 * Math.PI) / n;
  const pt = (i: number, radius: number): [number, number] => [cx + radius * Math.cos(angle(i)), cy + radius * Math.sin(angle(i))];
  const ring = (k: number) => Array.from({ length: n }, (_, i) => pt(i, (k / max) * r).map((v) => v.toFixed(1)).join(',')).join(' ');
  const data = items.map((it, i) => pt(i, (Math.min(Math.max(it.value, 0), max) / max) * r).map((v) => v.toFixed(1)).join(',')).join(' ');

  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="mx-auto w-full max-w-[240px]" role="img" aria-label="维度评分雷达图">
      {Array.from({ length: max }, (_, k) => k + 1).map((k) => (
        <polygon key={k} points={ring(k)} fill={k % 2 ? 'none' : '#F1F5F9'} stroke="#CBD5E1" strokeWidth={1} />
      ))}
      {items.map((it, i) => {
        const [x, y] = pt(i, r);
        return <line key={`axis-${it.label}`} x1={cx} y1={cy} x2={x} y2={y} stroke="#CBD5E1" strokeWidth={1} />;
      })}
      <polygon points={data} fill="rgba(37,99,235,0.22)" stroke="#2563EB" strokeWidth={2} strokeLinejoin="round" />
      {items.map((it, i) => {
        const [x, y] = pt(i, (Math.min(Math.max(it.value, 0), max) / max) * r);
        return <circle key={`dot-${it.label}`} cx={x} cy={y} r={3.5} fill="#2563EB" />;
      })}
      {items.map((it, i) => {
        const [x, y] = pt(i, r + 20);
        return (
          <text key={`label-${it.label}`} x={x} y={y} textAnchor="middle" dominantBaseline="middle" fontSize={11} fill="#334155">
            {it.label}
          </text>
        );
      })}
    </svg>
  );
}
