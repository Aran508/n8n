import { pickFiles } from '../App';
import { IPlus, ITrash, IUpload } from '../components/Icons';
import { projectLength } from '../core/timeline';
import { session, useSession } from '../state/session';
import { fmtDuration, timeAgo } from '../util';

export function Projects({ onNew }: { onNew: () => void }) {
  const s = useSession();
  return (
    <div className="page">
      <header className="page-head">
        <h1>Projects</h1>
        <div className="head-actions">
          <button className="btn glass" onClick={pickFiles}>
            <IUpload /> Import audio
          </button>
          <button className="btn primary" onClick={onNew}>
            <IPlus /> New project
          </button>
        </div>
      </header>
      {s.projects.length === 0 ? (
        <div className="empty-state">
          <img src="art/drummer-robot.jpg" alt="" />
          <h2>No projects yet</h2>
          <p>Create a project or drop audio files anywhere in this window.</p>
        </div>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Tracks</th>
              <th>Length</th>
              <th>Sample rate</th>
              <th>Modified</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {s.projects.map((p) => (
              <tr key={p.id} onDoubleClick={() => void session.openProject(p.id)}>
                <td>
                  <button className="link strong" onClick={() => void session.openProject(p.id)}>
                    {p.name}
                  </button>
                  {s.project?.id === p.id && <span className="chip">open</span>}
                </td>
                <td>{p.tracks.length}</td>
                <td>{fmtDuration(projectLength(p) / p.sampleRate)}</td>
                <td>{p.sampleRate / 1000} kHz</td>
                <td>{timeAgo(p.modifiedAt)}</td>
                <td>
                  <button
                    className="icon-btn"
                    title="Delete project"
                    onClick={() => {
                      if (confirm(`Delete “${p.name}” and its stored audio from this device? This cannot be undone.`)) void session.deleteProject(p);
                    }}
                  >
                    <ITrash />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
