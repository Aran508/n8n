//! SRI shared core: the versioned project manifest and pure timeline edits.
//!
//! This crate is the cross-platform source of truth used by the Tauri desktop
//! shell and (via FFI) the Android app. It must stay byte-compatible with the
//! TypeScript model in `desktop/src/core/types.ts` — the manifest JSON
//! (`sri-project.json`) is the contract. All positions are integer sample frames.

use serde::{Deserialize, Serialize};

pub const MANIFEST_VERSION: u32 = 4;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetRef {
    pub id: String,
    pub file_name: String,
    pub sha256: String,
    pub format: String,
    pub byte_length: u64,
    pub channels: u16,
    pub sample_rate: u32,
    pub frames: u64,
    pub imported_at: String,
    /// Provenance of generated audio such as AI-separated stems (manifest v3).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub derivation: Option<Derivation>,
}

/// Provenance of generated audio (manifest v3+), tagged by `kind`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Derivation {
    /// An AI-separated stem of another asset (manifest v3).
    Separation(Separation),
    /// Audio rendered from a pattern with a built-in instrument (manifest v4). No stored bytes.
    Pattern(PatternSource),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PatternSource {
    pub pattern_id: String,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Separation {
    pub source_asset_id: String,
    pub source_offset: u64,
    pub length: u64,
    pub stem: String,
    pub model: String,
    pub model_version: String,
    pub job_id: String,
    pub quality: Quality,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Quality {
    pub rating: String,
    pub note: String,
    pub share_db: f64,
    pub rms_dbfs: f64,
    pub residual_db: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Clip {
    pub id: String,
    pub asset_id: String,
    pub start: u64,
    pub source_offset: u64,
    pub length: u64,
    pub gain: f32,
    /// Linear fade-in length in frames (manifest v2).
    pub fade_in: u64,
    /// Linear fade-out length in frames (manifest v2).
    pub fade_out: u64,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: String,
    pub name: String,
    pub color: String,
    pub gain: f32,
    pub pan: f32,
    pub mute: bool,
    pub solo: bool,
    pub locked: bool,
    pub clips: Vec<Clip>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Marker {
    pub id: String,
    pub frame: u64,
    pub name: String,
}

/// One note of a pattern, in grid steps (manifest v4).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PatternNote {
    pub step: u32,
    pub length: u32,
    pub pitch: u8,
    pub velocity: f32,
}

/// A loop of notes played by a built-in instrument (manifest v4).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pattern {
    pub id: String,
    pub name: String,
    pub instrument: String,
    pub bars: u32,
    pub steps_per_beat: u32,
    pub notes: Vec<PatternNote>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoopRegion {
    pub start: u64,
    pub end: u64,
    pub enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub manifest_version: u32,
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub modified_at: String,
    pub sample_rate: u32,
    pub tempo: f64,
    pub time_signature: [u32; 2],
    pub assets: Vec<AssetRef>,
    pub tracks: Vec<Track>,
    pub markers: Vec<Marker>,
    /// Loop region (manifest v2); `null` when none is defined.
    pub r#loop: Option<LoopRegion>,
    /// Instrument patterns (manifest v4).
    pub patterns: Vec<Pattern>,
}

#[derive(Debug, PartialEq)]
pub enum CoreError {
    Json(String),
    NewerVersion(u32),
    Invalid(String),
    NotFound(String),
    Locked,
    OutOfRange,
}

impl std::fmt::Display for CoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{self:?}")
    }
}
impl std::error::Error for CoreError {}

/// Parse and validate a manifest. Newer versions are refused, never guessed.
pub fn parse_project(json: &str) -> Result<Project, CoreError> {
    let mut v: serde_json::Value = serde_json::from_str(json).map_err(|e| CoreError::Json(e.to_string()))?;
    let ver = v.get("manifestVersion").and_then(|x| x.as_u64()).ok_or_else(|| CoreError::Invalid("manifestVersion".into()))? as u32;
    if ver > MANIFEST_VERSION {
        return Err(CoreError::NewerVersion(ver));
    }
    if ver < 1 {
        return Err(CoreError::Invalid("manifestVersion".into()));
    }
    let mut cur = ver;
    while cur < MANIFEST_VERSION {
        migrate(&mut v, cur)?;
        cur += 1;
    }
    let p: Project = serde_json::from_value(v).map_err(|e| CoreError::Json(e.to_string()))?;
    validate(&p)?;
    Ok(p)
}

/// Upgrade a raw manifest from version `from` to `from + 1` (mirrors desktop/src/core/manifest.ts).
fn migrate(v: &mut serde_json::Value, from: u32) -> Result<(), CoreError> {
    match from {
        1 => {
            let obj = v.as_object_mut().ok_or_else(|| CoreError::Invalid("manifest".into()))?;
            obj.insert("loop".into(), serde_json::Value::Null);
            if let Some(tracks) = obj.get_mut("tracks").and_then(|t| t.as_array_mut()) {
                for t in tracks {
                    if let Some(clips) = t.get_mut("clips").and_then(|c| c.as_array_mut()) {
                        for c in clips {
                            if let Some(c) = c.as_object_mut() {
                                c.insert("fadeIn".into(), 0.into());
                                c.insert("fadeOut".into(), 0.into());
                            }
                        }
                    }
                }
            }
            obj.insert("manifestVersion".into(), 2.into());
            Ok(())
        }
        // v2 -> v3: assets may carry an optional `derivation`. Nothing to change.
        2 => {
            let obj = v.as_object_mut().ok_or_else(|| CoreError::Invalid("manifest".into()))?;
            obj.insert("manifestVersion".into(), 3.into());
            Ok(())
        }
        // v3 -> v4: instrument patterns.
        3 => {
            let obj = v.as_object_mut().ok_or_else(|| CoreError::Invalid("manifest".into()))?;
            obj.insert("patterns".into(), serde_json::Value::Array(vec![]));
            obj.insert("manifestVersion".into(), 4.into());
            Ok(())
        }
        n => Err(CoreError::Invalid(format!("no migration from v{n}"))),
    }
}

pub fn serialize_project(p: &Project) -> String {
    serde_json::to_string_pretty(p).expect("project is always serialisable")
}

pub fn validate(p: &Project) -> Result<(), CoreError> {
    if p.sample_rate == 0 {
        return Err(CoreError::Invalid("sampleRate".into()));
    }
    let mut pattern_ids = std::collections::HashSet::new();
    for pt in &p.patterns {
        if !pattern_ids.insert(pt.id.as_str()) || pt.bars == 0 || pt.bars > 64 || pt.steps_per_beat == 0 || pt.steps_per_beat > 16 {
            return Err(CoreError::Invalid(format!("pattern {}", pt.id)));
        }
        if pt.notes.iter().any(|n| n.length == 0 || n.pitch > 127 || !(0.0..=1.0).contains(&n.velocity)) {
            return Err(CoreError::Invalid(format!("pattern {} note", pt.id)));
        }
    }
    for a in &p.assets {
        match &a.derivation {
            Some(Derivation::Separation(d)) => {
                if d.length == 0 || d.source_asset_id == a.id || !p.assets.iter().any(|x| x.id == d.source_asset_id) {
                    return Err(CoreError::Invalid(format!("asset {} derivation", a.id)));
                }
                if !["good", "fair", "poor", "silent"].contains(&d.quality.rating.as_str()) {
                    return Err(CoreError::Invalid(format!("asset {} derivation.quality", a.id)));
                }
            }
            Some(Derivation::Pattern(d)) => {
                if !pattern_ids.contains(d.pattern_id.as_str()) {
                    return Err(CoreError::Invalid(format!("asset {} derivation pattern", a.id)));
                }
            }
            None => {}
        }
    }
    for t in &p.tracks {
        for c in &t.clips {
            let a = p.assets.iter().find(|a| a.id == c.asset_id).ok_or_else(|| CoreError::Invalid(format!("clip {} references unknown asset", c.id)))?;
            if c.length == 0 {
                return Err(CoreError::Invalid(format!("clip {} has zero length", c.id)));
            }
            if c.source_offset + c.length > a.frames {
                return Err(CoreError::Invalid(format!("clip {} exceeds source", c.id)));
            }
            if c.fade_in + c.fade_out > c.length {
                return Err(CoreError::Invalid(format!("clip {} fades longer than clip", c.id)));
            }
        }
    }
    Ok(())
}

fn locate(p: &Project, clip_id: &str) -> Result<(usize, usize), CoreError> {
    for (ti, t) in p.tracks.iter().enumerate() {
        if let Some(ci) = t.clips.iter().position(|c| c.id == clip_id) {
            return Ok((ti, ci));
        }
    }
    Err(CoreError::NotFound(clip_id.into()))
}

/// Move one clip in time (optionally to another track). Nothing else changes.
pub fn move_clip(p: &Project, clip_id: &str, new_start: u64, to_track: Option<&str>) -> Result<Project, CoreError> {
    let (ti, ci) = locate(p, clip_id)?;
    if p.tracks[ti].locked {
        return Err(CoreError::Locked);
    }
    let mut out = p.clone();
    let mut clip = out.tracks[ti].clips.remove(ci);
    clip.start = new_start;
    let dest = match to_track {
        Some(id) => out.tracks.iter().position(|t| t.id == id).ok_or_else(|| CoreError::NotFound(id.into()))?,
        None => ti,
    };
    if out.tracks[dest].locked {
        return Err(CoreError::Locked);
    }
    out.tracks[dest].clips.push(clip);
    Ok(out)
}

/// Split a clip at an absolute frame; the right half gets `right_id`.
pub fn split_clip(p: &Project, clip_id: &str, at: u64, right_id: &str) -> Result<Project, CoreError> {
    let (ti, ci) = locate(p, clip_id)?;
    if p.tracks[ti].locked {
        return Err(CoreError::Locked);
    }
    let c = &p.tracks[ti].clips[ci];
    if at <= c.start || at >= c.start + c.length {
        return Err(CoreError::OutOfRange);
    }
    let left_len = at - c.start;
    let mut out = p.clone();
    let right_len = c.length - left_len;
    let left = Clip { length: left_len, fade_in: c.fade_in.min(left_len), fade_out: 0, ..c.clone() };
    let right = Clip { id: right_id.into(), start: at, source_offset: c.source_offset + left_len, length: right_len, fade_in: 0, fade_out: c.fade_out.min(right_len), ..c.clone() };
    out.tracks[ti].clips.splice(ci..=ci, [left, right]);
    Ok(out)
}

pub fn project_length(p: &Project) -> u64 {
    p.tracks.iter().flat_map(|t| t.clips.iter()).map(|c| c.start + c.length).max().unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Project {
        let asset = |id: &str, frames| AssetRef { id: id.into(), file_name: format!("{id}.wav"), sha256: "x".into(), format: "wav".into(), byte_length: 0, channels: 1, sample_rate: 48000, frames, imported_at: String::new(), derivation: None };
        let clip = |id: &str, a: &str, start, len| Clip { id: id.into(), asset_id: a.into(), start, source_offset: 0, length: len, gain: 1.0, fade_in: 0, fade_out: 0, name: id.into() };
        let track = |id: &str, clips| Track { id: id.into(), name: id.into(), color: "#fff".into(), gain: 1.0, pan: 0.0, mute: false, solo: false, locked: false, clips };
        Project {
            manifest_version: MANIFEST_VERSION,
            id: "p".into(),
            name: "Test".into(),
            created_at: String::new(),
            modified_at: String::new(),
            sample_rate: 48000,
            tempo: 120.0,
            time_signature: [4, 4],
            assets: vec![asset("vox", 10000), asset("vln", 8000)],
            tracks: vec![track("t1", vec![clip("c1", "vox", 0, 10000)]), track("t2", vec![clip("c2", "vln", 1000, 8000)])],
            markers: vec![],
            r#loop: None,
            patterns: vec![],
        }
    }

    #[test]
    fn move_only_touches_one_clip() {
        let p = sample();
        let m = move_clip(&p, "c2", 5000, None).unwrap();
        assert_eq!(m.tracks[1].clips[0].start, 5000);
        assert_eq!(m.tracks[0], p.tracks[0]);
        assert_eq!(m.assets, p.assets);
    }

    #[test]
    fn split_is_contiguous() {
        let p = split_clip(&sample(), "c1", 4000, "c1b").unwrap();
        let c = &p.tracks[0].clips;
        assert_eq!((c[0].length, c[1].start, c[1].source_offset, c[1].length), (4000, 4000, 4000, 6000));
        assert_eq!(split_clip(&sample(), "c1", 0, "x"), Err(CoreError::OutOfRange));
    }

    #[test]
    fn locked_tracks_reject_edits() {
        let mut p = sample();
        p.tracks[1].locked = true;
        assert_eq!(move_clip(&p, "c2", 0, None), Err(CoreError::Locked));
    }

    #[test]
    fn manifest_round_trip_and_validation() {
        let p = sample();
        assert_eq!(parse_project(&serialize_project(&p)).unwrap(), p);
        let newer = serialize_project(&p).replace(&format!("\"manifestVersion\": {MANIFEST_VERSION}"), "\"manifestVersion\": 9");
        assert_eq!(parse_project(&newer), Err(CoreError::NewerVersion(9)));
        let mut bad = p.clone();
        bad.tracks[0].clips[0].length = 20000;
        assert!(validate(&bad).is_err());
        assert_eq!(project_length(&p), 10000);
    }

    /// The TypeScript app's current manifest must parse and re-serialise identically.
    #[test]
    fn parses_typescript_manifest_v4_fixture() {
        let json = include_str!("../fixtures/ts-manifest-v4.json");
        let p = parse_project(json).unwrap();
        assert_eq!(p.tracks.len(), 4);
        let pat = &p.patterns[0];
        assert_eq!((pat.instrument.as_str(), pat.bars, pat.steps_per_beat, pat.notes.len()), ("kit-808", 1, 4, 2));
        let drum_asset = p.assets.iter().find(|a| matches!(&a.derivation, Some(Derivation::Pattern(d)) if d.pattern_id == pat.id)).expect("pattern asset");
        assert_eq!((drum_asset.format.as_str(), drum_asset.frames), ("pattern", 96000));
        assert_eq!(p.r#loop, None);
        // Same data after a Rust round trip (JSON number spelling like 1 vs 1.0 may differ).
        assert_eq!(parse_project(&serialize_project(&p)).unwrap(), p);
        assert_eq!(p.tracks[0].clips[1].source_offset, 48000);
        assert!(p.tracks[0].mute, "source track is muted after separation");
        let d = p.assets.iter().find_map(|a| match &a.derivation {
            Some(Derivation::Separation(d)) => Some(d),
            _ => None,
        }).expect("derived stem");
        assert_eq!((d.stem.as_str(), d.source_asset_id.as_str(), d.length), ("vocals", "ast_vox", 48000));
        assert_eq!(d.quality.residual_db, Some(-28.5));
    }

    /// Phase 3 (v3) files gain an empty pattern list.
    #[test]
    fn migrates_v3_manifest() {
        let p = parse_project(include_str!("../fixtures/ts-manifest-v3.json")).unwrap();
        assert_eq!(p.manifest_version, 4);
        assert!(p.patterns.is_empty());
        assert!(p.assets.iter().any(|a| matches!(a.derivation, Some(Derivation::Separation(_)))));
    }

    #[test]
    fn rejects_pattern_asset_without_pattern() {
        let mut v: serde_json::Value = serde_json::from_str(include_str!("../fixtures/ts-manifest-v4.json")).unwrap();
        v["patterns"] = serde_json::Value::Array(vec![]);
        assert!(matches!(parse_project(&v.to_string()), Err(CoreError::Invalid(m)) if m.contains("derivation pattern")));
    }

    /// Phase 2 (v2) files are migrated unchanged.
    #[test]
    fn migrates_v2_manifest() {
        let p = parse_project(include_str!("../fixtures/ts-manifest-v2.json")).unwrap();
        assert_eq!(p.manifest_version, MANIFEST_VERSION);
        assert!(p.assets.iter().all(|a| a.derivation.is_none()));
    }

    #[test]
    fn rejects_derivation_with_unknown_source() {
        let mut v: serde_json::Value = serde_json::from_str(include_str!("../fixtures/ts-manifest-v4.json")).unwrap();
        for a in v["assets"].as_array_mut().unwrap() {
            if a.get("derivation").is_some_and(|d| d["kind"] == "separation") {
                a["derivation"]["sourceAssetId"] = "nope".into();
            }
        }
        assert!(parse_project(&v.to_string()).is_err());
    }

    /// Old (v1) files written by Phase 1 are migrated, exactly like the TS migration.
    #[test]
    fn migrates_v1_manifest() {
        let p = parse_project(include_str!("../fixtures/ts-manifest-v1.json")).unwrap();
        assert_eq!(p.manifest_version, MANIFEST_VERSION);
        assert!(p.tracks.iter().flat_map(|t| &t.clips).all(|c| c.fade_in == 0 && c.fade_out == 0));
    }

    #[test]
    fn split_carries_fades() {
        let mut p = sample();
        p.tracks[0].clips[0].fade_in = 2000;
        p.tracks[0].clips[0].fade_out = 2000;
        let s = split_clip(&p, "c1", 1000, "r").unwrap();
        let c = &s.tracks[0].clips;
        assert_eq!((c[0].fade_in, c[0].fade_out, c[1].fade_in, c[1].fade_out), (1000, 0, 0, 2000));
    }
}
