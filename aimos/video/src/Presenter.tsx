import {useCurrentFrame, useVideoConfig} from 'remotion';
import type {RenderDoc} from './types';

/** An illustrated host. Deliberately a drawing: it can never be mistaken for a real person. */
export const Presenter: React.FC<{who: NonNullable<RenderDoc['presenter']>; open: number; mood: string; accent: string}> = ({who, open, mood, accent}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const t = frame / fps;
  const bob = Math.sin(t * 2.1) * 6;
  const tilt = Math.sin(t * 1.3) * 1.8;
  const blink = t % 3.4 < 0.13 ? 0.1 : 1;
  const wave = mood === 'explain' ? Math.sin(t * 3) * 7 - 34 : Math.sin(t * 9) * 16 - 118;
  return (
    <svg viewBox="0 0 1000 1000" style={{width: '100%', height: '100%', overflow: 'visible'}}>
      <g stroke="#0b1220" strokeWidth={7} strokeLinejoin="round" strokeLinecap="round">
        <g transform={`rotate(${wave} 675 745)`}>
          <rect x={628} y={700} width={95} height={290} rx={46} fill={who.shirt} />
          <circle cx={675} cy={1000} r={50} fill={who.skin} />
        </g>
        <path d="M250 1000 C250 740 340 640 500 640 C660 640 750 740 750 1000 Z" fill={who.shirt} />
        <path d="M340 1000 L360 700 L430 650 L570 650 L640 700 L660 1000 Z" fill="#2b3a52" />
        <rect x={420} y={830} width={160} height={90} rx={12} fill={accent} />
        <g transform={`translate(0 ${bob}) rotate(${tilt} 500 600)`}>
          <rect x={445} y={540} width={110} height={130} rx={40} fill={who.skin} />
          <circle cx={300} cy={400} r={38} fill={who.skin} /><circle cx={700} cy={400} r={38} fill={who.skin} />
          <rect x={300} y={180} width={400} height={420} rx={185} fill={who.skin} />
          <path d="M290 370 C270 180 380 110 510 115 C660 115 735 210 708 370 C680 290 620 260 540 262 C440 266 350 270 290 370 Z" fill={who.hair} />
          <g transform={`translate(0 ${390 * (1 - blink)}) scale(1 ${blink})`}>
            <ellipse cx={415} cy={390} rx={20} ry={27} fill="#0b1220" /><ellipse cx={585} cy={390} rx={20} ry={27} fill="#0b1220" />
          </g>
          <g fill="none" strokeWidth={10} stroke={accent}>
            <circle cx={415} cy={390} r={66} /><circle cx={585} cy={390} r={66} /><path d="M481 385 Q500 372 519 385" />
          </g>
          <path d={`M430 505 Q500 ${520 + 14} 570 505 Q500 ${530 + open * 95} 430 505 Z`} fill="#7d2434" />
        </g>
      </g>
      <text x={500} y={887} textAnchor="middle" fontFamily="Inter" fontWeight={900} fontSize={34} fill="#0b1220">AI HOST</text>
    </svg>
  );
};
