import { useCallback, useMemo, useRef } from 'react';
import {
  ResponsiveContainer, ScatterChart, Scatter, XAxis, YAxis,
  CartesianGrid, Label, ReferenceLine, ReferenceArea, Tooltip,
} from 'recharts';
import { ZONE_LABEL, funnelHalf, funnelRange, shareAxis, type ZoneLines, type ZoneKey } from '../../utils/tagZones';

/**
 * 태그 지형 지도 — 가로 작품 수(로그), 세로 100위 안 비율.
 * **우연 범위(95%) 깔때기 두 줄**을 그리고, 그 밖의 점에만 구역 색과 이름을 준다(2026-12-06). 큰 태그는 모두 평균선 둘레에 붙고 작은 태그만
 * 위아래로 퍼지는 것은 표본 크기 탓이라, 평균선 위아래로 이분하면 우연을 구역으로 불렀다. 범위 안의 점은 회색(가리키면 이름).
 * 세로선 = 흔한 태그 기준(cut). 공모전 '전체 참여작'도 같은 그림을 쓴다(세로 = 500위 진입률 — 이름은 props).
 */

const ZONE_COLOR: Record<ZoneKey, string> = {
  mainstream: 'var(--np-zone-mainstream)',
  gem: 'var(--np-zone-gem)',
  saturated: 'var(--np-zone-saturated)',
};
const NONE_COLOR = 'var(--np-zone-none)';

export interface MapPoint { tag: string; zone: ZoneKey | null; n: number; share: number; top: number }
type ShapeProps = { cx?: number; cy?: number; payload?: MapPoint; 'data-recharts-item-index'?: number };

interface Props {
  rows: MapPoint[];
  lines: ZoneLines;
  /** 펼친 태그 — 지도 강조는 이것만 따른다(2026-10-18). */
  active: string | null;
  /** 검색·구역 필터 중이면 맞는 태그만 진하게 */
  matches: Set<string> | null;
  onPick: (tag: string) => void;
  /** 축 이름(데일리: 작품 수 · 100위 안 비율 · 100위 안) */
  xName?: string;
  yName?: string;
  topName?: string;
}

/** 1·2·5 × 10^k 눈금(도메인 안) */
function logTicks(lo: number, hi: number): number[] {
  const out: number[] = [];
  for (let e = Math.floor(Math.log10(Math.max(1, lo))); 10 ** e <= hi; e++) {
    for (const m of [1, 2, 5]) {
      const v = m * 10 ** e;
      if (v >= lo && v <= hi) out.push(v);
    }
  }
  return out;
}

const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;
const num = (v: number) => (Number.isInteger(v) ? v.toLocaleString('ko-KR') : v.toFixed(1));

export default function TagTerrainMap({ rows, lines, active, matches, onPick, xName = '작품 수', yName = '100위 안 비율', topName = '100위 안' }: Props) {
  const countDomain = useMemo(() => {
    const counts = rows.map(d => d.n);
    return [Math.min(...counts) * 0.8, Math.max(...counts) * 1.35] as [number, number];
  }, [rows]);
  const xTicks = useMemo(() => logTicks(countDomain[0], countDomain[1]), [countDomain]);
  const yAxis = useMemo(() => shareAxis(lines.p0, Math.max(0, ...rows.map(d => d.share))), [lines, rows]);
  const yMax = yAxis.top;

  // 깔때기: 가로(로그) 40 점에서 위 · 아래 끝. 0 · 위 끝에서 자른다.
  const funnel = useMemo(() => {
    const [lo, hi] = countDomain;
    const pts = Array.from({ length: 40 }, (_, i) => lo * (hi / lo) ** (i / 39)).filter(n => n >= 1);
    return {
      upper: pts.map(n => ({ n, share: Math.min(yMax, lines.p0 + funnelHalf(lines, n)) })),
      lower: pts.map(n => ({ n, share: Math.max(0, lines.p0 - funnelHalf(lines, n)) })),
    };
  }, [countDomain, lines, yMax]);

  // 이름표: 구역 점만 — 구역마다 작품 수 순으로 번갈아. 회색 점은 가리킬 때만.
  const labelPriority = useMemo(() => {
    const within = new Map<string, number>();
    for (const z of ['mainstream', 'gem', 'saturated'] as ZoneKey[]) {
      rows.filter(t => t.zone === z).sort((a, b) => b.n - a.n).forEach((t, i) => within.set(t.tag, i));
    }
    return [...within.entries()].sort((a, b) => a[1] - b[1]).reduce((m, [tag], i) => m.set(tag, i), new Map<string, number>());
  }, [rows]);

  const Tip = useCallback(({ active: on, payload }: { active?: boolean; payload?: { payload: MapPoint }[] }) => {
    const d = on && payload?.[0]?.payload;
    if (!d || !('top' in d)) return null;
    return (
      <div className="chart-tip">
        <b>{d.tag}</b>
        <span style={d.zone ? { color: `var(--np-zone-${d.zone}-text)` } : undefined}>{d.zone ? ZONE_LABEL[d.zone] : '우연 범위 안(구역 없음)'}</span>
        <span>{xName} {num(d.n)}편 · {topName} {num(d.top)}편 · {yName} {pct(d.share)}</span>
        <span>이 크기의 우연 범위 {funnelRange(lines, d.n)}</span>
      </div>
    );
  }, [lines, xName, yName, topName]);

  const dot = useCallback((props: unknown) => {
    const { cx, cy, payload } = props as ShapeProps;
    if (cx == null || cy == null || !payload) return <g />;
    const on = payload.tag === active;
    const r = on ? 7 : payload.zone ? 5 : 3.5;
    const fade = matches && !matches.has(payload.tag) ? 0.12 : 1;
    return (
      <g opacity={fade}>
        <circle cx={cx} cy={cy} r={r} fillOpacity={payload.zone ? 0.9 : 0.5}
          fill={payload.zone ? ZONE_COLOR[payload.zone] : NONE_COLOR}
          stroke={on ? 'var(--np-text-heading)' : 'var(--np-canvas)'} strokeWidth={on ? 2.2 : 1}
          style={{ cursor: 'pointer' }} onClick={() => onPick(payload.tag)} />
      </g>
    );
  }, [active, matches, onPick]);

  // 이름표는 점과 다른 층에 — 이미 놓인 이름표와 겹치지 않을 때만 붙인다(2026-10-18). 렌더 패스마다 초기화.
  const boxes = useRef<{ x1: number; y1: number; x2: number; y2: number }[]>([]);
  const label = useCallback((props: unknown) => {
    const p = props as ShapeProps;
    const { cx, cy, payload } = p;
    if ((p['data-recharts-item-index'] ?? 0) === 0) boxes.current = [];
    if (cx == null || cy == null || !payload) return <g />;
    const on = payload.tag === active;
    if (matches && !matches.has(payload.tag)) return <g />;
    if (!on && (labelPriority.get(payload.tag) ?? 999) >= 24) return <g />;
    const halfW = payload.tag.length * 6 + 4;
    for (const y of [cy - 9, cy + 18]) {
      const box = { x1: cx - halfW, y1: y - 11, x2: cx + halfW, y2: y + 3 };
      const hit = boxes.current.some(b => box.x1 < b.x2 && b.x1 < box.x2 && box.y1 < b.y2 && b.y1 < box.y2);
      if (!hit || on) {
        boxes.current.push(box);
        return <text x={cx} y={y} textAnchor="middle" className={`tag-map__label${on ? ' is-on' : ''}`} style={{ pointerEvents: 'none' }}>{payload.tag}</text>;
      }
    }
    return <g />;
  }, [active, matches, labelPriority]);

  const zoneName = (z: ZoneKey, position: 'insideTopLeft' | 'insideTopRight' | 'insideBottomRight') => ({
    value: ZONE_LABEL[z], position, dy: position.startsWith('insideTop') ? 16 : -6, dx: position.endsWith('Left') ? 6 : -6,
    className: `tag-map__zone tag-map__zone--${z}`,
  });
  const axisTick = { fontSize: 11, fill: 'var(--np-text-secondary)' };
  const none = () => <g />;
  const funnelLine = { stroke: 'var(--np-text-secondary)', strokeWidth: 1.2, strokeOpacity: 0.55 };

  return (
    <div className="tag-map__chart">
      <ResponsiveContainer width="100%" height="100%">
        <ScatterChart margin={{ top: 28, right: 22, bottom: 30, left: 6 }}>
          <CartesianGrid stroke="var(--np-border)" strokeDasharray="3 3" vertical={false} />
          <ReferenceArea x1={countDomain[0]} x2={lines.cut} y1={lines.p0} y2={yMax} fillOpacity={0} ifOverflow="hidden" label={zoneName('gem', 'insideTopLeft')} />
          <ReferenceArea x1={lines.cut} x2={countDomain[1]} y1={lines.p0} y2={yMax} fillOpacity={0} ifOverflow="hidden" label={zoneName('mainstream', 'insideTopRight')} />
          <ReferenceArea x1={lines.cut} x2={countDomain[1]} y1={0} y2={lines.p0} fillOpacity={0} ifOverflow="hidden" label={zoneName('saturated', 'insideBottomRight')} />
          <ReferenceLine y={lines.p0} stroke="var(--np-text-secondary)" strokeDasharray="4 4" strokeOpacity={0.6}
            label={{ value: `전체 ${pct(lines.p0)}`, position: 'insideLeft', dy: -8, className: 'tag-map__avg' }} />
          <ReferenceLine x={lines.cut} stroke="var(--np-text-secondary)" strokeDasharray="4 4" strokeOpacity={0.6}
            label={{ value: `${num(lines.cut)}편`, position: 'insideBottomLeft', dx: 4, className: 'tag-map__avg' }} />
          <XAxis type="number" dataKey="n" name={xName} scale="log" domain={countDomain}
            stroke="var(--np-border)" tick={axisTick} tickLine={false} ticks={xTicks} allowDataOverflow>
            <Label value={xName} position="insideBottom" offset={-16} style={axisTick} />
          </XAxis>
          <YAxis type="number" dataKey="share" name={yName} domain={[yAxis.bottom, yMax]} ticks={yAxis.ticks}
            tickFormatter={pct} allowDataOverflow stroke="var(--np-border)" tick={axisTick} tickLine={false} width={44}>
            <Label value={`↑ ${yName}`} position="insideTopLeft" offset={-20} style={axisTick} />
          </YAxis>
          <Tooltip content={<Tip />} cursor={false} isAnimationActive={false} />
          <Scatter data={funnel.upper} line={funnelLine} shape={none} isAnimationActive={false} legendType="none" tooltipType="none" style={{ pointerEvents: 'none' }} />
          <Scatter data={funnel.lower} line={funnelLine} shape={none} isAnimationActive={false} legendType="none" tooltipType="none" style={{ pointerEvents: 'none' }} />
          <Scatter data={rows} isAnimationActive={false} shape={dot} />
          <Scatter data={rows} isAnimationActive={false} shape={label} legendType="none" tooltipType="none" style={{ pointerEvents: 'none' }} />
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  );
}
