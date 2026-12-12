import { useState } from 'react';
import { session, useSession } from '../state/session';

export function Settings() {
  const s = useSession();
  const [name, setName] = useState(s.userName);
  const ctxRate = s.project?.sampleRate;
  return (
    <div className="page">
      <header className="page-head">
        <h1>Settings</h1>
      </header>
      <div className="settings">
        <section>
          <h3>Profile</h3>
          <label>
            Display name
            <input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => session.setUserName(name.trim() || 'Producer')} />
          </label>
        </section>
        <section>
          <h3>Audio engine</h3>
          <dl>
            <dt>Engine</dt>
            <dd>{session.engine?.name ?? 'Web Audio development engine (starts when a project is open)'}</dd>
            <dt>Processing</dt>
            <dd>32-bit float, project sample rate{ctxRate ? ` (${ctxRate / 1000} kHz)` : ''}</dd>
            <dt>Output device / buffer size</dt>
            <dd>System default. Device, ASIO/WASAPI and buffer-size selection arrive with the native JUCE engine (see AUDIO_ENGINE_SPEC.md).</dd>
          </dl>
        </section>
        <section>
          <h3>Privacy</h3>
          <p className="hint">SRI works fully offline. Your recordings are stored only on this device and are never uploaded. Cloud processing, if added later, will require explicit per-project consent.</p>
        </section>
      </div>
    </div>
  );
}
