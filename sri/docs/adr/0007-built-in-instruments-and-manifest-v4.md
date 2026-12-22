# ADR 0007: Built-in instruments, patterns and manifest v4

Status: accepted (pulled forward from Phase 6 at the product owner's request, during Phase 3)

## Context
The product owner asked for instruments and tools to make their own music in SRI, not only to rearrange imported or separated audio. The roadmap puts MIDI and the piano roll in Phase 6, after the native engine. Waiting for that engine would leave the web app with no way to create music for several phases.

Options considered:
1. **Sample-based instruments** (SoundFonts, sample packs). They sound realistic, but each pack needs a licence review, adds tens of megabytes, and the hosted viewer only serves a few file types.
2. **Live Web Audio synth nodes.** They don't render identically in the native engine, and the result would depend on the browser.
3. **Offline, deterministic synthesis in pure TypeScript** (`src/core/instruments.ts`). Each note is rendered to samples by our own code (oscillators, filters, envelopes, FM, Karplus–Strong, seeded noise). The result is the same on every device, needs no assets, has no third-party licence, and can be ported to the Rust/C++ engine later.

## Decision
- Option 3. There are 13 instruments: two drum kits, synth bass, sub bass, electric piano, organ, pad, lead, synth strings, synth brass, plucked string, bell and marimba. The UI labels them **Synthesised**, and the strings and brass are described as synthesised, not recorded.
- A **pattern** is a loop of notes played by one instrument:
  - `{id, name, instrument, bars, stepsPerBeat, notes[{step, length, pitch, velocity}]}`.
  - Positions are in grid steps; the frame position comes from the project's tempo and time signature.
- **Manifest v4:**
  - The project gains `patterns: Pattern[]`.
  - An asset may carry `derivation {kind: 'pattern', patternId, createdAt}` with `format: 'pattern'`. Such an asset has **no stored bytes**: its audio is rendered from the notes on open and after each edit.
  - `asset.frames` always equals the pattern's length at the current tempo (`syncPatternAssets`). A clip that played the whole pattern follows the new length; other clips are clamped.
  - Migration 3 → 4 adds `patterns: []`.
  - Rust mirrors it with `Derivation` as an enum tagged by `kind`.
  - The contract fixture is `core/fixtures/ts-manifest-v4.json`.
- Pattern clips are ordinary clips: move, trim, split, copy/paste, fades, mute/solo and export all work unchanged, because the rendered audio sits in the same decoded-asset map as imported audio.
- `AudioEngine` gains `audition()` / `stopAudition()` / `auditionPosition()` for note previews and the editor's loop preview. The JUCE engine will implement the same calls.
- Every voice is scaled by `OUTPUT_TRIM` (0.6, about −4.4 dB), so that a beat, a bass line and chords played together stay under 0 dBFS at unity track gain.

## Consequences
- Older SRI builds refuse v4 files with a "newer SRI" message.
- Rendering runs on the UI thread. It is cached per note, and a typical 4-bar pattern renders in a few milliseconds. Very dense 8-bar pad patterns can take tens of milliseconds per edit. The native engine will move this off the UI thread.
- MIDI file import/export and the full Phase 6 piano roll (velocity lanes, quantise, automation) build on this note model. Mapping a pattern to `midi_events` is direct: ticks = steps × (PPQ / stepsPerBeat).
- Instrument sound quality is good enough for sketching, not comparable to sampled or commercial instruments. Sampled instruments can be added later as another instrument kind, after a licence review.
