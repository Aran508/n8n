import { CREW, PLANNED_PAGES } from '../features';
import type { Page } from '../state/session';

export function Planned({ page }: { page: Page }) {
  const info = PLANNED_PAGES[page]!;
  const crew = CREW.filter((c) => c.page === page);
  return (
    <div className="page">
      <header className="page-head">
        <h1>{info.title}</h1>
        <span className="pill planned">Planned · Phase {info.phase}</span>
      </header>
      <div className="planned">
        <div className="planned-crew">
          {crew.map((c) => (
            <figure key={c.id}>
              <img src={c.avatar} alt={c.name} />
              <figcaption>
                <b>{c.name}</b>
                <small>{c.role}</small>
              </figcaption>
            </figure>
          ))}
        </div>
        <div>
          <p className="lead">{info.summary}</p>
          <ul>
            {info.bullets.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
          <p className="hint">This module is not implemented yet, so it has no controls. See DEVELOPMENT_ROADMAP.md for scope and acceptance criteria.</p>
        </div>
      </div>
    </div>
  );
}
