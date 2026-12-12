//! SRI shared core: the versioned project manifest and pure timeline edits.
//!
//! This crate is the cross-platform source of truth used by the Tauri desktop
//! shell and (via FFI) the Android app. It must stay byte-compatible with the
//! TypeScript model in `desktop/src/core/types.ts` — the manifest JSON
//! (`sri-project.json`) is the contract. All positions are integer sample frames.

use serde::{Deserialize, Serialize};

pub const MANIFEST_VERSION: u32 = 1;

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
    let v: serde_json::Value = serde_json::from_str(json).map_err(|e| CoreError::Json(e.to_string()))?;
    let ver = v.get("manifestVersion").and_then(|x| x.as_u64()).ok_or_else(|| CoreError::Invalid("manifestVersion".into()))? as u32;
    if ver > MANIFEST_VERSION {
        return Err(CoreError::NewerVersion(ver));
    }
    // Future: run migrations ver -> MANIFEST_VERSION here.
    let p: Project = serde_json::from_value(v).map_err(|e| CoreError::Json(e.to_string()))?;
    validate(&p)?;
    Ok(p)
}

pub fn serialize_project(p: &Project) -> String {
    serde_json::to_string_pretty(p).expect("project is always serialisable")
}

pub fn validate(p: &Project) -> Result<(), CoreError> {
    if p.sample_rate == 0 {
        return Err(CoreError::Invalid("sampleRate".into()));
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
    let left = Clip { length: left_len, ..c.clone() };
    let right = Clip { id: right_id.into(), start: at, source_offset: c.source_offset + left_len, length: c.length - left_len, ..c.clone() };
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
        let asset = |id: &str, frames| AssetRef { id: id.into(), file_name: format!("{id}.wav"), sha256: "x".into(), format: "wav".into(), byte_length: 0, channels: 1, sample_rate: 48000, frames, imported_at: String::new() };
        let clip = |id: &str, a: &str, start, len| Clip { id: id.into(), asset_id: a.into(), start, source_offset: 0, length: len, gain: 1.0, name: id.into() };
        let track = |id: &str, clips| Track { id: id.into(), name: id.into(), color: "#fff".into(), gain: 1.0, pan: 0.0, mute: false, solo: false, locked: false, clips };
        Project {
            manifest_version: 1,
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
        let newer = serialize_project(&p).replace("\"manifestVersion\": 1", "\"manifestVersion\": 9");
        assert_eq!(parse_project(&newer), Err(CoreError::NewerVersion(9)));
        let mut bad = p.clone();
        bad.tracks[0].clips[0].length = 20000;
        assert!(validate(&bad).is_err());
        assert_eq!(project_length(&p), 10000);
    }

    /// The TypeScript app's manifest must parse here (cross-language contract).
    #[test]
    fn parses_typescript_manifest_fixture() {
        let json = include_str!("../fixtures/ts-manifest-v1.json");
        let p = parse_project(json).unwrap();
        assert_eq!(p.tracks.len(), 2);
    }
}
