import {interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import type {Anim, Shape, Tone} from './types';

const TONES: Record<Tone, string> = {
  metal: '#a9b4c2', dark: '#46536a', accent: '#ffb020', hot: '#ff5a3c',
  cool: '#3fb6ff', good: '#3ddc97', muted: '#6b7890', ink: '#f2f5fa',
};

/** Point at fraction p (0..1) along a polyline. */
const along = (pts: [number, number][], p: number): [number, number] => {
  const seg = pts.slice(1).map((b, i) => {
    const a = pts[i]!;
    return {a, b, len: Math.hypot(b[0] - a[0], b[1] - a[1])};
  });
  let left = p * seg.reduce((s, x) => s + x.len, 0);
  for (const {a, b, len} of seg) {
    if (left <= len && len > 0) return [a[0] + ((b[0] - a[0]) * left) / len, a[1] + ((b[1] - a[1]) * left) / len];
    left -= len;
  }
  return pts[pts.length - 1]!;
};

const transformFor = (anim: Anim | null | undefined, t: number, cx: number, cy: number, progress: number): string => {
  if (!anim) return '';
  switch (anim.type) {
    case 'spin': return `rotate(${(t * anim.rpm * 6) % 360} ${cx} ${cy})`;
    case 'move': return `translate(${anim.dx * progress} ${anim.dy * progress})`;
    case 'swing': {
      const s = Math.sin(2 * Math.PI * anim.hz * t);
      return `translate(${anim.dx * s} ${anim.dy * s})`;
    }
    case 'pulse': {
      const s = 1 + 0.06 * Math.sin(2 * Math.PI * anim.hz * t);
      return `translate(${cx} ${cy}) scale(${s}) translate(${-cx} ${-cy})`;
    }
    case 'stretch': {
      // Grows downward from the top edge, the way a bolt stretches away from its head.
      return `translate(0 ${cy}) scale(1 ${1 + (anim.sy - 1) * progress}) translate(0 ${-cy})`;
    }
  }
};

const gearPath = (x: number, y: number, r: number, teeth: number): string => {
  const pts: string[] = [];
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2;
    const s = (Math.PI * 2) / teeth;
    for (const [da, rad] of [[0, r * 0.84], [0.18, r], [0.45, r], [0.63, r * 0.84]] as const) {
      pts.push(`${x + Math.cos(a + da * s) * rad},${y + Math.sin(a + da * s) * rad}`);
    }
  }
  return `M${pts.join('L')}Z`;
};

const center = (s: Shape): [number, number] => {
  switch (s.kind) {
    case 'rect': return [s.x + s.w / 2, s.anim?.type === 'stretch' ? s.y : s.y + s.h / 2];
    case 'poly': case 'line': case 'flow': {
      const n = s.points.length;
      return [s.points.reduce((a, p) => a + p[0], 0) / n, s.points.reduce((a, p) => a + p[1], 0) / n];
    }
    case 'arrow': return [(s.from[0] + s.to[0]) / 2, (s.from[1] + s.to[1]) / 2];
    default: return [s.x, s.y];
  }
};

const Body: React.FC<{s: Shape; t: number; grow: number}> = ({s, t, grow}) => {
  const c = TONES[s.tone ?? 'metal'];
  const fill = 'hatch' in s && s.hatch ? `url(#hatch-${s.tone ?? 'metal'})` : c;
  const edge = {stroke: '#0b1220', strokeWidth: 4, strokeLinejoin: 'round' as const};
  switch (s.kind) {
    case 'rect': return <rect x={s.x} y={s.y} width={s.w} height={s.h} rx={s.r ?? 8} fill={fill} {...edge} stroke={s.hatch ? c : edge.stroke} />;
    case 'circle': return s.hollow
      ? <circle cx={s.x} cy={s.y} r={s.radius} fill="none" stroke={c} strokeWidth={14} />
      : <circle cx={s.x} cy={s.y} r={s.radius} fill={fill} {...edge} />;
    case 'poly': return <polygon points={s.points.map((p) => p.join(',')).join(' ')} fill={fill} {...edge} stroke={s.hatch ? c : edge.stroke} />;
    case 'line': return (
      <polyline points={s.points.map((p) => p.join(',')).join(' ')} fill="none" stroke={c} strokeWidth={s.width ?? 8}
        strokeLinecap="round" strokeLinejoin="round" pathLength={s.dashed ? undefined : 1}
        strokeDasharray={s.dashed ? '22 18' : 1} strokeDashoffset={s.dashed ? 0 : 1 - grow} />
    );
    case 'arrow': {
      const [x1, y1] = s.from;
      const x2 = x1 + (s.to[0] - x1) * grow;
      const y2 = y1 + (s.to[1] - y1) * grow;
      const a = Math.atan2(s.to[1] - y1, s.to[0] - x1);
      const head = (d: number, spread: number) => `${x2 - Math.cos(a + spread) * d},${y2 - Math.sin(a + spread) * d}`;
      return (
        <g>
          <line x1={x1} y1={y1} x2={x2 - Math.cos(a) * 24} y2={y2 - Math.sin(a) * 24} stroke={c} strokeWidth={14} strokeLinecap="round" />
          <polygon points={`${x2},${y2} ${head(48, 0.5)} ${head(48, -0.5)}`} fill={c} />
        </g>
      );
    }
    case 'label': {
      const size = s.size ?? 56;
      return (
        <g>
          {s.to ? <><line x1={s.x} y1={s.y + 14} x2={s.to[0]} y2={s.to[1]} stroke={TONES.ink} strokeWidth={4} opacity={0.7} />
            <circle cx={s.to[0]} cy={s.to[1]} r={9} fill={TONES.ink} /></> : null}
          <text x={s.x} y={s.y} textAnchor="middle" fontSize={size} fontWeight={800} fill={s.tone ? c : TONES.ink}
            stroke="#0b1220" strokeWidth={12} paintOrder="stroke" strokeLinejoin="round">{s.text}</text>
        </g>
      );
    }
    case 'gear': return <><path d={gearPath(s.x, s.y, s.radius, s.teeth)} fill={c} {...edge} /><circle cx={s.x} cy={s.y} r={s.radius * 0.25} fill="#0b1220" /></>;
    case 'disc': return (
      <g>
        <circle cx={s.x} cy={s.y} r={s.radius} fill={c} {...edge} />
        <circle cx={s.x} cy={s.y} r={s.radius * 0.5} fill={TONES.dark} {...edge} />
        <circle cx={s.x} cy={s.y} r={s.radius * 0.16} fill="#0b1220" />
        {Array.from({length: 5}, (_, i) => (i / 5) * Math.PI * 2).map((a) => (
          <circle key={a} cx={s.x + Math.cos(a) * s.radius * 0.33} cy={s.y + Math.sin(a) * s.radius * 0.33} r={s.radius * 0.05} fill="#0b1220" />
        ))}
        {Array.from({length: s.holes}, (_, i) => {
          const a = (i / s.holes) * Math.PI * 2;
          return [0.62, 0.75, 0.88].map((k, j) => (
            <circle key={`${i}-${j}`} cx={s.x + Math.cos(a + j * 0.12) * s.radius * k} cy={s.y + Math.sin(a + j * 0.12) * s.radius * k} r={s.radius * 0.035} fill="#0b1220" />
          ));
        })}
      </g>
    );
    case 'spring': {
      const pts = Array.from({length: s.coils * 2 + 1}, (_, i) =>
        `${s.x + (i % 2 ? s.w / 2 : -s.w / 2)},${s.y + (i / (s.coils * 2)) * s.h}`);
      return <polyline points={pts.join(' ')} fill="none" stroke={c} strokeWidth={14} strokeLinejoin="round" strokeLinecap="round" />;
    }
    case 'bolt': {
      const {x, y, h, w} = s;
      const threads = Math.max(3, Math.floor((h * 0.45) / 22));
      return (
        <g>
          <rect x={x - w} y={y - w * 0.8} width={w * 2} height={w * 0.8} rx={8} fill={c} {...edge} />
          <rect x={x - w / 2} y={y} width={w} height={h} fill={c} {...edge} />
          {Array.from({length: threads}, (_, i) => y + h - 14 - i * 22).map((ty) => (
            <line key={ty} x1={x - w / 2} x2={x + w / 2} y1={ty} y2={ty - 10} stroke="#0b1220" strokeWidth={5} />
          ))}
        </g>
      );
    }
    case 'flow': return (
      <g>{Array.from({length: s.count}, (_, i) => {
        const p = (t * 0.35 + i / s.count) % 1;
        const [x, y] = along(s.points, p);
        return <circle key={i} cx={x} cy={y} r={13} fill={c} opacity={Math.sin(p * Math.PI)} />;
      })}</g>
    );
  }
};

/** Draws shapes on a 1000 x 1000 board. `at` is seconds after the scene starts. */
export const Diagram: React.FC<{shapes: Shape[]}> = ({shapes}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const t = frame / fps;
  return (
    <svg viewBox="0 0 1000 1000" style={{width: '100%', height: '100%', overflow: 'visible', fontFamily: 'Inter'}}>
      <defs>
        {(Object.keys(TONES) as Tone[]).map((k) => (
          <pattern key={k} id={`hatch-${k}`} width={22} height={22} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width={22} height={22} fill={TONES[k]} opacity={0.28} />
            <line x1={0} y1={0} x2={0} y2={22} stroke={TONES[k]} strokeWidth={8} />
          </pattern>
        ))}
      </defs>
      {shapes.map((s, i) => {
        const local = frame - (s.at ?? 0) * fps;
        if (local < 0) return null;
        const appear = spring({frame: local, fps, config: {damping: 16, stiffness: 140}, durationInFrames: 18});
        const progress = interpolate(local, [0, fps * 1.4], [0, 1], {extrapolateRight: 'clamp', easing: (x) => 1 - (1 - x) ** 3});
        const [cx, cy] = center(s);
        return (
          <g key={i} opacity={Math.min(1, appear)} transform={transformFor(s.anim, local / fps, cx, cy, progress)}>
            <Body s={s} t={local / fps} grow={Math.min(1, progress * 1.4)} />
          </g>
        );
      })}
    </svg>
  );
};
export {TONES};
