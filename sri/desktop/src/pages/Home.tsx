import { useMemo, useState } from 'react';
import { pickFiles } from '../App';
import { IArrow, IChevron, IDownload, IPlay, IPlus, ISearch, IUpload } from '../components/Icons';
import { projectLength } from '../core/timeline';
import type { Project } from '../core/types';
import { CREW } from '../features';
import { session, useSession } from '../state/session';
import { fmtBytes, fmtDuration, timeAgo } from '../util';

const CARD_ART = ['art/violin-robot.jpg', 'art/drummer-robot.jpg', 'art/hero-robot.jpg'];

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

function projSeconds(p: Project) {
  return projectLength(p) / p.sampleRate;
}

export function Home({ onNew }: { onNew: () => void }) {
  const s = useSession();
  const [q, setQ] = useState('');
  const recent = s.projects.slice(0, 2);
  const results = useMemo(
    () => (q.trim() ? s.projects.filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 6) : []),
    [q, s.projects],
  );

  const stats = useMemo(() => {
    const audioSec = s.projects.reduce((t, p) => t + p.assets.reduce((a, x) => a + x.frames / x.sampleRate, 0), 0);
    const tracks = s.projects.reduce((t, p) => t + p.tracks.length, 0);
    const clips = s.projects.reduce((t, p) => t + p.tracks.reduce((a, x) => a + x.clips.length, 0), 0);
    return { audioSec, tracks, clips, exports: s.exports.length };
  }, [s.projects, s.exports]);

  const live = CREW.filter((c) => c.status === 'available').length;

  return (
    <div className="home">
      <header className="home-head">
        <h1>
          {greeting()}, <b>{s.userName}</b>
        </h1>
        <div className="search">
          <ISearch />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search projects" aria-label="Search projects" />
          {results.length > 0 && (
            <div className="search-results">
              {results.map((p) => (
                <button key={p.id} onClick={() => void session.openProject(p.id)}>
                  {p.name}
                  <small>{fmtDuration(projSeconds(p))}</small>
                </button>
              ))}
            </div>
          )}
          {q.trim() && results.length === 0 && <div className="search-results empty">No projects match “{q}”.</div>}
        </div>
        <div className="head-actions">
          <button className="round-btn" title="Import audio" onClick={pickFiles}>
            <IUpload />
          </button>
          <button className="round-btn" title="New project" onClick={onNew}>
            <IPlus />
          </button>
        </div>
      </header>

      <div className="home-grid">
        {/* HERO */}
        <section className="hero">
          <div className="hero-copy">
            <span className="pill">
              <i className="dot live" /> Phase 3 · AI stem separation (beta)
            </span>
            <h2>SRI Studio</h2>
            <p>Import a song, split it into vocals, drums, bass and other with one click (the AI model runs right here, in your browser), then cut, loop and rearrange the parts on their own tracks. Every edit is non-destructive.</p>
            <div className="hero-actions">
              <button className="btn primary" onClick={pickFiles}>
                <IUpload /> Import audio
              </button>
              <button className="btn glass" onClick={() => void session.loadDemo()}>
                <IPlay /> Try the demo
              </button>
            </div>
            <div className="hero-crew">
              {CREW.slice(0, 3).map((c) => (
                <img key={c.id} src={c.avatar} alt={c.name} title={`${c.name} — ${c.role}`} />
              ))}
              <span className="pill light">
                {live} of {CREW.length} crew live
              </span>
            </div>
          </div>
          <img className="hero-robot" src="art/hero-robot.jpg" alt="SRI funk robot holding a synth orb" />
        </section>

        {/* RECENT LIST */}
        <section className="quick-list">
          {recent.map((p, i) => (
            <QuickItem
              key={p.id}
              img={CARD_ART[i % CARD_ART.length]}
              title={p.name}
              sub={`${p.tracks.length} track${p.tracks.length === 1 ? '' : 's'} · ${fmtDuration(projSeconds(p))}`}
              onClick={() => void session.openProject(p.id)}
            />
          ))}
          {/* Fill remaining slots with real actions so the panel is never a fake list. */}
          {[
            <QuickItem key="make" img={CARD_ART[3 % CARD_ART.length]} title="Make a beat" sub="13 instruments, beat grid & piano roll" onClick={() => session.go('instruments')} />,
            <QuickItem key="imp" img={CARD_ART[0]} title="Import a song" sub="WAV, MP3, FLAC, OGG, M4A" onClick={pickFiles} />,
            <QuickItem key="demo" img={CARD_ART[1]} title="Open the demo session" sub="4 synthesized stems to play with" onClick={() => void session.loadDemo()} />,
            <QuickItem key="new" img={CARD_ART[2]} title="Start a blank project" sub="44.1 – 96 kHz" onClick={onNew} />,
          ].slice(0, 3 - recent.length)}
        </section>

        {/* PROJECT CARDS */}
        <section className="cards-sec">
          <div className="sec-head">
            <h3>Studio Sessions</h3>
            <button className="link" onClick={() => session.go('projects')}>
              See all
            </button>
          </div>
          <div className="cards">
            {s.projects.length === 0 ? (
              <>
                <button className="card big" onClick={pickFiles} style={{ backgroundImage: `url(${CARD_ART[0]})` }}>
                  <span className="card-fab">
                    <IUpload />
                  </span>
                  <div className="card-body">
                    <h4>Your first session</h4>
                    <p>Drop any song here or click to import. SRI keeps the original file untouched and works on a 32-bit float copy.</p>
                  </div>
                </button>
                <button className="card" onClick={onNew} style={{ backgroundImage: `url(${CARD_ART[1]})` }}>
                  <div className="card-body">
                    <h4>Blank project</h4>
                  </div>
                </button>
              </>
            ) : (
              s.projects.slice(0, 3).map((p, i) => (
                <button
                  key={p.id}
                  className={`card ${i === 0 ? 'big' : ''}`}
                  onClick={() => void session.openProject(p.id)}
                  style={{ backgroundImage: `url(${CARD_ART[i % CARD_ART.length]})` }}
                >
                  {i === 0 && (
                    <span className="card-fab">
                      <IPlay />
                    </span>
                  )}
                  <div className="card-body">
                    <h4>{p.name}</h4>
                    {i === 0 && (
                      <p>
                        {p.tracks.length} tracks · {p.assets.length} source file{p.assets.length === 1 ? '' : 's'} · {p.sampleRate / 1000} kHz · edited {timeAgo(p.modifiedAt)}
                      </p>
                    )}
                  </div>
                </button>
              ))
            )}
            {s.projects.length > 0 && s.projects.length < 3 && (
              <button className="card" onClick={onNew} style={{ backgroundImage: `url(${CARD_ART[1]})` }}>
                <span className="card-fab">
                  <IPlus />
                </span>
                <div className="card-body">
                  <h4>New session</h4>
                </div>
              </button>
            )}
            {s.projects.length < 2 && (
              <button className="card" onClick={() => session.go('ai')} style={{ backgroundImage: `url(${CARD_ART[2]})` }}>
                <div className="card-body">
                  <h4>Split stems</h4>
                  <p>Beta · built in, one click</p>
                </div>
              </button>
            )}
          </div>
        </section>

        {/* STATS */}
        <section className="stats">
          <div className="sec-head">
            <h3>Your Statistic</h3>
            <button className="icon-link" onClick={() => session.go('projects')} title="Open projects">
              <IArrow />
            </button>
          </div>
          <div className="stat-panel">
            <div className="ring">
              <svg viewBox="0 0 200 200" aria-hidden>
                <defs>
                  <radialGradient id="blob" cx="40%" cy="35%">
                    <stop offset="0%" stopColor="#ffb08a" />
                    <stop offset="55%" stopColor="#e2554a" />
                    <stop offset="100%" stopColor="#5b2a6e" />
                  </radialGradient>
                </defs>
                <path className="blob" d="M100 12c30 0 62 14 76 44s6 66-14 90-52 40-82 36-58-26-66-58S20 60 42 38 70 12 100 12z" fill="url(#blob)" />
                <circle cx="100" cy="100" r="58" fill="#2a1013" />
              </svg>
              <div className="ring-label">
                <small>Audio imported</small>
                <strong>{fmtDuration(stats.audioSec)}</strong>
              </div>
            </div>
            <div className="stat-row">
              <Stat value={s.projects.length} label="Projects" color="#e2554a" />
              <Stat value={stats.tracks} label="Tracks" color="#f2a65a" />
              <Stat value={stats.exports} label="Exports" color="#8f8cf2" />
            </div>
          </div>
        </section>

        {/* EXPORTS */}
        <section className="exports-sec">
          <div className="sec-head">
            <h3>Last Exports</h3>
          </div>
          {s.exports.length === 0 ? (
            <div className="export-row empty">
              <IDownload /> Nothing exported yet. Open a project in the Arrangement Studio and use Export.
            </div>
          ) : (
            s.exports.slice(0, 2).map((e) => (
              <div className="export-row" key={e.id}>
                <div className="export-badge">WAV</div>
                <div className="export-main">
                  <b>{e.fileName}</b>
                  <span className="chip">
                    {e.sampleRate / 1000} kHz · {e.bitDepth}-bit{e.bitDepth === 32 ? ' float' : ''}
                  </span>
                </div>
                <div className="export-meta">
                  <b>{fmtDuration(e.frames / e.sampleRate)}</b>
                  <small>
                    {fmtBytes(e.bytes)} · peak {(20 * Math.log10(e.peak || 1e-9)).toFixed(1)} dBFS{e.clippedSamples ? ` · ${e.clippedSamples} clipped` : ''}
                  </small>
                </div>
                <small className="when">{timeAgo(e.createdAt)}</small>
              </div>
            ))
          )}
        </section>
      </div>
    </div>
  );
}

function QuickItem({ img, title, sub, onClick }: { img: string; title: string; sub: string; onClick: () => void }) {
  return (
    <button className="quick" onClick={onClick}>
      <img src={img} alt="" />
      <div>
        <b>{title}</b>
        <small>{sub}</small>
      </div>
      <IChevron />
    </button>
  );
}

function Stat({ value, label, color }: { value: number; label: string; color: string }) {
  return (
    <div className="stat">
      <span className="stat-ico" style={{ background: color }}>
        {label[0]}
      </span>
      <b>{value.toLocaleString()}</b>
      <small>{label}</small>
    </div>
  );
}
