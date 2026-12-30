use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum QuotaWindow {
    #[serde(rename = "5h")]
    FiveHour,
    Weekly,
    Other,
}

impl QuotaWindow {
    pub fn sort_rank(self) -> u8 {
        match self {
            Self::FiveHour => 0,
            Self::Weekly => 1,
            Self::Other => 2,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum QuotaStatus {
    Ready,
    Missing,
    Unsupported,
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum QuotaOrigin {
    Live,
    Snapshot,
    None,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum QuotaSourceFilter {
    #[default]
    All,
    Codex,
    Antigravity,
}

impl QuotaSourceFilter {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::All => "all",
            Self::Codex => "codex",
            Self::Antigravity => "antigravity",
        }
    }

    pub fn from_raw(raw: Option<&str>) -> Self {
        match raw {
            Some("codex") => Self::Codex,
            Some("antigravity") => Self::Antigravity,
            _ => Self::All,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaBucket {
    pub id: String,
    pub label: String,
    pub window: QuotaWindow,
    pub window_minutes: Option<u64>,
    pub remaining_percent: f64,
    pub used_percent: f64,
    pub resets_at: Option<String>,
    pub description: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaGroup {
    pub id: String,
    pub name: String,
    pub subtitle: Option<String>,
    pub buckets: Vec<QuotaBucket>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaExtraInfo {
    pub has_credits: bool,
    pub unlimited: bool,
    pub credits_balance: Option<String>,
    pub reset_credits_available: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceQuota {
    pub id: String,
    pub name: String,
    pub status: QuotaStatus,
    pub origin: QuotaOrigin,
    pub plan_type: Option<String>,
    pub fetched_at: String,
    pub snapshot_at: Option<String>,
    pub groups: Vec<QuotaGroup>,
    pub extra: Option<QuotaExtraInfo>,
    pub error_message: Option<String>,
    #[serde(default)]
    pub cached: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaQueryOptions {
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub force: bool,
    #[serde(default)]
    pub cache_only: bool,
    #[serde(default)]
    pub lang: Option<String>,
    #[serde(default)]
    pub locale: Option<String>,
}

impl QuotaQueryOptions {
    pub fn normalized_source(&self) -> QuotaSourceFilter {
        QuotaSourceFilter::from_raw(self.source.as_deref())
    }

    pub fn resolved_locale(
        &self,
        fallback: crate::core::i18n::Locale,
    ) -> crate::core::i18n::Locale {
        fn non_empty(opt: &Option<String>) -> Option<&str> {
            opt.as_deref().map(str::trim).filter(|s| !s.is_empty())
        }
        crate::core::i18n::Locale::parse(non_empty(&self.lang))
            .or_else(|| crate::core::i18n::Locale::parse(non_empty(&self.locale)))
            .unwrap_or(fallback)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaBatchResponse {
    pub updated_at: Option<String>,
    pub sources: BTreeMap<String, SourceQuota>,
}

/// Unified return payload for `fetch_quota`, matching JS `window.widget.getQuota(...)`:
/// - `source = "all"` returns `QuotaBatchResponse`
/// - `source = "codex" | "antigravity"` returns `SourceQuota` or `null` (when `cacheOnly` misses).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum QuotaResponse {
    Batch(QuotaBatchResponse),
    Single(Option<SourceQuota>),
}

/// Clamp a finite number to `[0.0, 100.0]` and round to 1 decimal place (avoiding `-0.0`).
pub fn round_percent(value: f64) -> f64 {
    if !value.is_finite() {
        return 0.0;
    }
    let clamped = value.clamp(0.0, 100.0);
    let rounded = (clamped * 10.0).round() / 10.0;
    if rounded == 0.0 {
        0.0
    } else {
        rounded
    }
}

/// Coerce a JSON value to finite `f64`, matching JS `Number(value)` for numbers and numeric strings.
pub fn json_f64(value: Option<&serde_json::Value>) -> Option<f64> {
    let v = value?;
    if let Some(f) = v.as_f64() {
        return f.is_finite().then_some(f);
    }
    if let Some(i) = v.as_i64() {
        return Some(i as f64);
    }
    if let Some(u) = v.as_u64() {
        return Some(u as f64);
    }
    if let Some(s) = v.as_str() {
        let trimmed = s.trim();
        if trimmed.is_empty() {
            return Some(0.0);
        }
        return trimmed.parse::<f64>().ok().filter(|f| f.is_finite());
    }
    if let Some(b) = v.as_bool() {
        return Some(if b { 1.0 } else { 0.0 });
    }
    None
}
