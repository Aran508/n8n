import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ACCEPT_ATTR } from './core/formats';
import { CREW, PLANNED_PAGES } from './features';
import { IAI, IAnalysis, IFolder, IHome, IMixer, IPiano, IPlus, ISamples, ISettings, IStudio, IX } from './components/Icons';
import { Instruments } from './pages/Instruments';
import { Home } from './pages/Home';
import { Planned } from './pages/Planned';
import { AiTools } from './pages/AiTools';
import { Projects } from './pages/Projects';
import { Settings } from './pages/Settings';
import { Studio } from './pages/Studio';
import { session, useSession, type Page } from './state/session';

const NAV: { page: Page; label: string; icon: ReactNode }[] = [
  { page: 'home', label: 'Home', icon: <IHome /> },
  { page: 'projects', label: 'Projects', icon: <IFolder /> },
  { page: 'analysis', label: 'Music Analysis', icon: <IAnalysis /> },
  { page: 'studio', label: 'Arrangement Studio', icon: <IStudio /> },
  { page: 'instruments', label: 'Instruments', icon: <IPiano /> },
  { page: 'mixer', label: 'Mixer', icon: <IMixer /> },
  { page: 'samples', label: 'Sample Library', icon: <ISamples /> },
  { page: 'ai', label: 'AI Tools', icon: <IAI /> },
  { page: 'settings', label: 'Settings', icon: <ISettings /> },
];

/** Global file picker so any page can trigger an import. */
export function pickFiles() {
  document.getElementById('sri-file-input')?.click();
}

export function App() {
  const s = useSession();
  const [newOpen, setNewOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);

  useEffect(() => {
    void session.refreshLibrary().then(() => {
      if (!session.state.persistent) session.toast('info', 'This browser view blocks local storage: projects work, but are not kept after you close or reload.');
    });
  }, []);

  useEffect(() => {
    let raf = 0;
    const loop = () => {
      session.tick();
      raf = requestAnimationFrame(loop);
    };
    if (s.playing) raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [s.playing]);

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length) void session.importFiles(files);
  };

  const showCrew = s.page !== 'studio';

  return (
    <div
      className="app-bg"
      onDragEnter={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        dragDepth.current++;
        setDragging(true);
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (!dragDepth.current) setDragging(false);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDrop}
    >
      <div className={`shell ${showCrew ? '' : 'no-crew'}`}>
        <nav className="rail" aria-label="Main navigation">
          <div className="logo" title="SRI">
            <span>S</span>
          </div>
          <div className="rail-items">
            {NAV.map((n) => (
              <button
                key={n.page}
                className={`rail-btn ${s.page === n.page ? 'active' : ''}`}
                onClick={() => session.go(n.page)}
                title={n.label + (PLANNED_PAGES[n.page] ? ` — planned (Phase ${PLANNED_PAGES[n.page]!.phase})` : '')}
                aria-label={n.label}
              >
                {n.icon}
                {PLANNED_PAGES[n.page] && <i className="planned-dot" />}
              </button>
            ))}
          </div>
          <button className="rail-new" title="New project" aria-label="New project" onClick={() => setNewOpen(true)}>
            <IPlus />
          </button>
        </nav>

        <main className="main">
          {s.page === 'home' && <Home onNew={() => setNewOpen(true)} />}
          {s.page === 'projects' && <Projects onNew={() => setNewOpen(true)} />}
          {s.page === 'studio' && <Studio onNew={() => setNewOpen(true)} />}
          {s.page === 'settings' && <Settings />}
          {s.page === 'instruments' && <Instruments />}
          {s.page === 'ai' && <AiTools />}
          {PLANNED_PAGES[s.page] && <Planned page={s.page} />}
        </main>

        {showCrew && (
          <aside className="crew" aria-label="SRI crew">
            <div className="crew-group">
              <img className="me" src="art/avatar-1.jpg" alt="" title={s.userName} />
              <div className="crew-sep" />
              {CREW.slice(0, 5).map((c) => (
                <CrewAvatar key={c.id} c={c} />
              ))}
            </div>
            <div className="crew-group">
              {CREW.slice(5).map((c) => (
                <CrewAvatar key={c.id} c={c} />
              ))}
            </div>
          </aside>
        )}
      </div>

      <input
        id="sri-file-input"
        type="file"
        multiple
        accept={ACCEPT_ATTR}
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) void session.importFiles(files);
        }}
      />

      {dragging && (
        <div className="drop-overlay">
          <div>Drop audio to import{s.project ? ` into “${s.project.name}”` : ' into a new project'}</div>
          <small>WAV · MP3 · FLAC · OGG · M4A/AAC — originals are stored unmodified</small>
        </div>
      )}

      {newOpen && <NewProjectDialog onClose={() => setNewOpen(false)} />}

      {s.confirm && (
        <div className="modal-bg" onPointerDown={() => s.confirm!.resolve(false)}>
          <div className="modal" role="alertdialog" aria-modal="true" onPointerDown={(e) => e.stopPropagation()}>
            <p style={{ margin: 0 }}>{s.confirm.text}</p>
            <div className="modal-actions">
              <button className="btn ghost" onClick={() => s.confirm!.resolve(false)}>
                Cancel
              </button>
              <button className="btn primary" autoFocus onClick={() => s.confirm!.resolve(true)}>
                {s.confirm.ok}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="toasts" role="status">
        {s.jobs.map((j) => (
          <div key={j.id} className="toast job">
            <div>
              {j.label} — {j.done}/{j.total}
              <div className="bar">
                <i style={{ width: `${(j.done / Math.max(1, j.total)) * 100}%` }} />
              </div>
            </div>
            {j.abort && (
              <button className="icon-btn" onClick={() => j.abort!.abort()} title="Cancel">
                <IX />
              </button>
            )}
          </div>
        ))}
        {s.toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}

function CrewAvatar({ c }: { c: (typeof CREW)[number] }) {
  return (
    <button className="crew-av" onClick={() => session.go(c.page)} title={`${c.name} — ${c.role}\n${c.status === 'available' ? 'Available now' : c.status === 'experimental' ? `Experimental · Phase ${c.phase}` : `Planned · Phase ${c.phase}`}`}>
      <img src={c.avatar} alt={c.name} />
      <i className={`status st-${c.status}`} />
      {c.status === 'available' && <span className="tag">Live</span>}
      {c.status === 'experimental' && <span className="tag exp">Beta</span>}
    </button>
  );
}

function NewProjectDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('');
  const [rate, setRate] = useState(48000);
  return (
    <div className="modal-bg" onMouseDown={onClose}>
      <form
        className="modal"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          void session.newProject(name, rate);
          onClose();
        }}
      >
        <h2>New project</h2>
        <label>
          Name
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Untitled project" />
        </label>
        <label>
          Project sample rate
          <select value={rate} onChange={(e) => setRate(Number(e.target.value))}>
            {[44100, 48000, 88200, 96000].map((r) => (
              <option key={r} value={r}>
                {r / 1000} kHz
              </option>
            ))}
          </select>
        </label>
        <p className="hint">All audio in the project is processed at this rate in 32-bit float. WAV files at this rate are imported bit-exact.</p>
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary">
            Create
          </button>
        </div>
      </form>
    </div>
  );
}
