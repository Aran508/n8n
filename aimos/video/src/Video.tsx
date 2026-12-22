import '@fontsource/inter/500.css';
import '@fontsource/inter/800.css';
import '@fontsource/inter/900.css';
import {AbsoluteFill, OffthreadVideo, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {Diagram} from './Diagram';
import {Presenter} from './Presenter';
import type {RenderDoc, TimedScene, Visual, Word} from './types';

const Title: React.FC<{text: string; accent: string; size: number}> = ({text, accent, size}) => (
  <div style={{fontWeight: 900, fontSize: size, lineHeight: 1.08, textAlign: 'center', letterSpacing: -1.5, textWrap: 'balance'}}>
    {text}
    <div style={{width: 130, height: 10, borderRadius: 5, background: accent, margin: '22px auto 0'}} />
  </div>
);

const Graph: React.FC<{v: Extract<Visual, {type: 'graph'}>; accent: string}> = ({v, accent}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const p = interpolate(frame, [0, fps * 2.2], [0, 1], {extrapolateRight: 'clamp'});
  const xy = v.points.map(([x, y]) => [120 + x * 800, 820 - y * 680] as const);
  const mark = v.marker ? xy[v.marker.index] : undefined;
  return (
    <svg viewBox="0 0 1000 1000" style={{width: '100%', height: '100%', overflow: 'visible', fontFamily: 'Inter'}}>
      <path d="M120 100 V820 H940" fill="none" stroke="#6b7890" strokeWidth={6} />
      <text x={530} y={890} fontSize={42} fontWeight={800} fill="#a9b4c2" textAnchor="middle">{v.x_label}</text>
      <text transform="translate(80 460) rotate(-90)" fontSize={42} fontWeight={800} fill="#a9b4c2" textAnchor="middle">{v.y_label}</text>
      <polyline points={xy.map((q) => q.join(',')).join(' ')} fill="none" stroke={accent} strokeWidth={16} strokeLinecap="round" strokeLinejoin="round" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - p} />
      {mark && v.marker && p === 1 ? <g>
        <circle cx={mark[0]} cy={mark[1]} r={24} fill="#f2f5fa" stroke="#0b1220" strokeWidth={8} />
        <text x={Math.min(Math.max(mark[0], 240), 760)} y={mark[1] - 48} fontSize={44} fontWeight={800} fill="#f2f5fa" stroke="#0b1220" strokeWidth={12} paintOrder="stroke" textAnchor="middle">{v.marker.text}</text>
      </g> : null}
    </svg>
  );
};

const Scene: React.FC<{scene: TimedScene; doc: RenderDoc}> = ({scene, doc}) => {
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  const v = scene.visual;
  const wide = width > height;
  const enter = spring({frame, fps, config: {damping: 18, stiffness: 120}, durationInFrames: 16});
  const titleSize = wide ? 62 : 74;
  // Everything lives inside the platform-safe area: clear of the top bar and of the caption/buttons strip.
  const box: React.CSSProperties = wide
    ? {left: 160, right: 160, top: 70, height: 780}
    : {left: 70, right: 70, top: 230, height: 1080};
  const board = (node: React.ReactNode, title?: string) => (
    <div style={{position: 'absolute', ...box, display: 'flex', flexDirection: 'column', gap: 34, alignItems: 'center'}}>
      {title ? <Title text={title} accent={doc.brand.accent} size={titleSize} /> : null}
      <div style={{flex: 1, minHeight: 0, width: '100%', transform: `scale(${0.94 + 0.06 * enter})`}}>{node}</div>
    </div>
  );
  switch (v.type) {
    case 'hook': return board(<Diagram shapes={v.shapes} />, v.text);
    case 'diagram': return board(<Diagram shapes={v.shapes} />, v.title);
    case 'graph': return board(<Graph v={v} accent={doc.brand.accent} />, v.title);
    case 'number': return board(
      <div style={{height: '100%', display: 'grid', alignContent: 'center', textAlign: 'center', gap: 20}}>
        <div style={{fontWeight: 900, fontSize: 250, letterSpacing: -10, color: doc.brand.accent, transform: `scale(${enter})`}}>{v.value}</div>
        <div style={{fontWeight: 800, fontSize: 62, textWrap: 'balance'}}>{v.caption}</div>
      </div>);
    case 'compare': return board(
      <div style={{display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 28, height: '100%', alignContent: 'center'}}>
        {[v.left, v.right].map((side, i) => (
          <div key={i} style={{background: doc.brand.surface, borderRadius: 36, padding: '34px 22px 50px'}}>
            <div style={{fontWeight: 900, fontSize: 48, textAlign: 'center', color: i ? '#3ddc97' : '#ff8a70'}}>{side.label}</div>
            <div style={{height: 480, marginTop: 24}}><Diagram shapes={side.shapes} /></div>
          </div>
        ))}
      </div>, v.title);
    case 'presenter': {
      const at = Math.floor(scene.start * fps) + frame;
      return board(doc.presenter ? <Presenter who={doc.presenter} open={doc.mouth[at] ?? 0} mood={v.mood} accent={doc.brand.accent} /> : null, v.text);
    }
    case 'footage': return board(
      <div style={{height: '100%', borderRadius: 40, overflow: 'hidden', background: doc.brand.surface, display: 'grid', placeItems: 'center'}}>
        {v.src
          ? <OffthreadVideo muted src={staticFile(v.src)} startFrom={Math.floor(v.start * fps)} style={{width: '100%', height: '100%', objectFit: 'cover'}} />
          : <div style={{fontSize: 56, fontWeight: 800, textAlign: 'center', padding: 60, color: '#ff8a70'}}>PREVIEW ONLY<br />film the real product for this shot</div>}
      </div>, v.text);
  }
};

/** Groups of up to four words that never run across the end of a sentence. */
const paginate = (words: Word[]): Word[][] => {
  const pages: Word[][] = [[]];
  for (const w of words) {
    const page = pages[pages.length - 1]!;
    if (page.length === 4 || /[.!?]$/.test(page[page.length - 1]?.text ?? '')) pages.push([w]);
    else page.push(w);
  }
  return pages;
};

const Captions: React.FC<{words: Word[]; accent: string}> = ({words, accent}) => {
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  const t = frame / fps;
  const page = paginate(words).filter((p) => (p[0]?.start ?? Infinity) <= t).pop();
  if (!page) return null;
  const current = page.filter((w) => w.start <= t).length - 1;
  const wide = width > height;
  return (
    <div style={{position: 'absolute', left: wide ? 200 : 80, right: wide ? 200 : 80, top: wide ? 890 : 1355, textAlign: 'center',
      fontWeight: 900, fontSize: wide ? 58 : 72, lineHeight: 1.15, textWrap: 'balance'}}>
      {page.map((w, i) => (
        <span key={i} style={{color: i === current ? accent : '#f2f5fa', WebkitTextStroke: '14px #0b1220', paintOrder: 'stroke fill', marginRight: 18, display: 'inline-block'}}>{w.text}</span>
      ))}
    </div>
  );
};

export const Video: React.FC<RenderDoc> = (doc) => {
  const frame = useCurrentFrame();
  const {fps, durationInFrames, width, height} = useVideoConfig();
  const wide = width > height;
  return (
    <AbsoluteFill style={{background: doc.brand.background, color: doc.brand.ink, fontFamily: 'Inter'}}>
      <AbsoluteFill style={{backgroundImage: 'linear-gradient(#ffffff0a 2px, transparent 2px), linear-gradient(90deg, #ffffff0a 2px, transparent 2px)',
        backgroundSize: '90px 90px', backgroundPosition: `0 ${(frame * 0.5) % 90}px`}} />
      {doc.scenes.map((s, i) => {
        const from = Math.floor(s.start * fps);
        const to = i === doc.scenes.length - 1 ? durationInFrames : Math.floor(doc.scenes[i + 1]!.start * fps);
        return <Sequence key={i} from={from} durationInFrames={Math.max(1, to - from)}><Scene scene={s} doc={doc} /></Sequence>;
      })}
      <Captions words={doc.scenes.flatMap((s) => s.words)} accent={doc.brand.accent} />
      <div style={{position: 'absolute', top: wide ? 24 : 140, left: 70, right: 70, display: 'flex', justifyContent: 'center', gap: 18}}>
        {doc.labels.map((l) => (
          <span key={l} style={{fontSize: wide ? 28 : 36, fontWeight: 800, padding: '8px 24px', borderRadius: 40, background: '#f2f5fa', color: '#0b1220'}}>{l}</span>
        ))}
      </div>
      <div style={{position: 'absolute', left: 0, bottom: 0, height: 10, width: `${(frame / durationInFrames) * 100}%`, background: doc.brand.accent}} />
    </AbsoluteFill>
  );
};
