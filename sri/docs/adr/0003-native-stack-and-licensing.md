# ADR-0003: Native stack and licensing constraints
Status: proposed · 2026-12-12

| Component | Licence | Constraint |
|---|---|---|
| Tauri 2 | MIT/Apache-2.0 | none |
| JUCE 8 | AGPLv3 or commercial | Commercial closed-source release needs a paid JUCE licence. Alternative: a separate engine process under AGPL (legal review required) |
| ASIO SDK | Steinberg proprietary | Requires the Steinberg licence agreement. Ship WASAPI first |
| VST3 SDK | MIT (since 3.8) | Confirm at integration time |
| FFmpeg | LGPL-2.1+ (no GPL parts) | Link dynamically, ship the source offer, avoid GPL/non-free configure flags |
| LAME (MP3) | LGPL | Same handling as FFmpeg. MP3 patents have expired |
| AAC encoder | varies | Prefer OS encoders (Media Foundation, AudioToolbox) |
| AI weights | varies; some non-commercial | Licence registry per model. Block `commercial_ok = 0` in release builds |

Decision is pending budget confirmation. Until then, keep the engine boundary process-separable.
