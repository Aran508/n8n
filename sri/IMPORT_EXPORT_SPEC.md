# SRI Import / Export Specification

## Import pipeline
1. **Read:** stream the file. Refuse zero-length files. Check the bytes read equal the file size.
2. **Hash:** SHA-256 of the original bytes, used for integrity, deduplication and relinking.
3. **Detect:** from magic bytes (`desktop/src/core/formats.ts`), never from the extension alone. RIFF/WAVE, fLaC, OggS (Vorbis/Opus/FLAC), FORM/AIFF/AIFC, ftyp (M4A/MP4), ID3 or MPEG sync (MP3), ADTS (AAC), MThd (MIDI), ASF GUID (WMA).
4. **Store original:** byte-identical, never rewritten.
5. **Decode working copy:** float32 at the project rate. If the source rate differs, resample explicitly and tell the user.
6. **Peaks:** min/max pyramid (64-frame base) cached to disk.
7. **Metadata:** title/artist/ISRC/BPM/key from tags where present, plus licence status `unknown` by default.

## Format support matrix
| Format | Phase 1 (webview) | Native (Phase 2/6) |
|---|---|---|
| WAV PCM 8/16/24/32, float 32/64 | ✅ own decoder, bit-exact at project rate | ✅ |
| WAV compressed codecs | platform decoder if supported | FFmpeg |
| FLAC | ✅ platform decoder | libFLAC / FFmpeg |
| MP3 | ✅ platform decoder | FFmpeg (minimp3 option) |
| AAC / M4A | ✅ platform decoder (Chromium) | Media Foundation / FFmpeg |
| OGG Vorbis / Opus | ✅ platform decoder | libvorbis / libopus |
| AIFF / AIF | ❌ planned, error message shown | FFmpeg / own decoder |
| WMA | ❌ planned | Media Foundation (Windows) |
| MIDI | ❌ planned (Phase 6), never treated as audio | own SMF parser → midi_events |
| Microphone recording | ✅ (browser engine) | **R** or the red button records onto a new “Vocal take N” track from the playhead, optionally while the song plays. Raw input (echo cancellation, noise suppression and auto gain off), stored as a lossless 32-bit float WAV at the project rate, then imported like any file (hashed, original bytes kept). Placed earlier by the browser's reported input + output latency. Warns when a take is near-silent or peaks at 0 dBFS. In the claude.ai viewer the browser may block the microphone; the app says so. |
| Folder / project archive | ❌ planned | |

Large files: Phase 1 refuses files over 2 GB. The native build streams from disk and supports RF64/W64.

## Export
### Phase 1 (implemented)
- **WAV:** 16-bit integer with TPDF dither (±1 LSB), 24-bit integer, 32-bit IEEE float. Mono or stereo. Project sample rate only.
- **Scope:** full mix (honours mute/solo) or **stems** (one file per track, mute/solo ignored, all starting at frame 0 and padded to project length, so they line up on re-import).
- **Reporting:** peak dBFS and the number of clipped samples, stored in export history. Integer exports above 0 dBFS clip and say so. 32-bit float keeps overs.
- **Project manifest JSON** download.
- **Instrument tracks** (ADR 0007) export like any track. Their audio is rendered from the pattern notes at export time; patterns keep their notes in the manifest (v4). MIDI file export of patterns is planned for Phase 6.

### Native (Phase 6)
| Format | Bit depth / quality | Sample rates |
|---|---|---|
| WAV / AIFF | 16, 24, 32f | 44.1, 48, 88.2, 96, 192 kHz |
| FLAC | 16, 24 | up to 192 kHz |
| MP3 (LAME) | CBR 128–320, VBR V0–V4 | 32/44.1/48 kHz only |
| AAC/M4A | 128–320 kbps | 44.1/48 kHz |
| OGG Vorbis | q0–q10 | ≤ 192 kHz |
| Opus | 64–510 kbps | 48 kHz internal |
| MIDI | SMF type 1 | n/a |
| Project archive `.sriproj` | zip of the project folder | n/a |

The UI offers only combinations the encoder supports (for example, MP3 never shows 96 kHz).
Rate conversion uses the high-quality resampler. Dither applies when reducing word length, with noise shaping as an option.

### Stem metadata
Implemented (Phase 3): when exported stems contain AI-separated audio, the bundle includes `SEPARATION-NOTES.txt`: per track, the stem, the model and version, the source file and the exact source region, the quality estimate and its note, plus the limits of separation and the rights notice. Planned: a machine-readable `stems.json` alongside it, with the source hash.

## Copyright
Exports of material derived from imported songs carry a notice in the export dialog: extracting audio does not grant rights to reuse it. Sample licence status is copied into export metadata.
