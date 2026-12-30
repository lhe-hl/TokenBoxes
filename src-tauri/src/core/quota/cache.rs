use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex as StdMutex, OnceLock};

use serde::{Deserialize, Serialize};

use crate::core::i18n::{append_cached_suffix, localize_source_quota, Locale};
use crate::core::ledger::{resolve_data_dir_with, resolve_home_dir, write_atomic_bytes};
use crate::core::quota::types::{QuotaBatchResponse, QuotaStatus, SourceQuota};
use crate::core::time_util::{now_iso_utc, parse_timestamp_str};

pub const QUOTA_CACHE_SCHEMA_VERSION: u32 = 1;
pub const DEFAULT_QUOTA_CACHE_TTL_MS: i64 = 5 * 60 * 1000;

static CACHE_WRITE_LOCK: OnceLock<StdMutex<()>> = OnceLock::new();

fn cache_write_lock() -> &'static StdMutex<()> {
    CACHE_WRITE_LOCK.get_or_init(|| StdMutex::new(()))
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaCache {
    pub schema_version: u32,
    pub updated_at: Option<String>,
    pub sources: BTreeMap<String, SourceQuota>,
}

pub fn empty_quota_cache() -> QuotaCache {
    QuotaCache {
        schema_version: QUOTA_CACHE_SCHEMA_VERSION,
        updated_at: None,
        sources: BTreeMap::new(),
    }
}

pub fn resolve_quota_cache_path() -> PathBuf {
    let home = resolve_home_dir();
    resolve_quota_cache_path_with(|key| std::env::var(key).ok(), std::env::consts::OS, &home)
}

pub fn resolve_quota_cache_path_with(
    env_get: impl Fn(&str) -> Option<String>,
    platform: &str,
    homedir: &Path,
) -> PathBuf {
    resolve_data_dir_with(env_get, platform, homedir).join("quota-cache.json")
}

/// Fault-tolerant loader for `quota-cache.json`: verifies `schemaVersion == 1` and parses
/// each cached source independently so one malformed entry never discards other sources.
pub fn load_quota_cache(file_path: &Path) -> QuotaCache {
    let Ok(raw) = fs::read_to_string(file_path) else {
        return empty_quota_cache();
    };
    let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return empty_quota_cache();
    };
    let Some(obj) = parsed.as_object() else {
        return empty_quota_cache();
    };
    let schema_ok = obj.get("schemaVersion").and_then(|v| {
        v.as_u64().or_else(|| {
            v.as_f64()
                .filter(|f| f.is_finite() && *f >= 0.0 && f.fract() == 0.0)
                .map(|f| f as u64)
        })
    }) == Some(u64::from(QUOTA_CACHE_SCHEMA_VERSION));
    let Some(sources_obj) = obj.get("sources").and_then(serde_json::Value::as_object) else {
        return empty_quota_cache();
    };
    if !schema_ok {
        return empty_quota_cache();
    }

    let updated_at = obj
        .get("updatedAt")
        .and_then(serde_json::Value::as_str)
        .map(ToString::to_string);

    let mut sources = BTreeMap::new();
    for (source_id, raw_entry) in sources_obj {
        if let Ok(entry) = serde_json::from_value::<SourceQuota>(raw_entry.clone()) {
            sources.insert(source_id.clone(), entry);
        }
    }

    QuotaCache {
        schema_version: QUOTA_CACHE_SCHEMA_VERSION,
        updated_at,
        sources,
    }
}

pub fn save_quota_cache_atomic(file_path: &Path, cache: &mut QuotaCache) -> std::io::Result<()> {
    cache.updated_at = Some(now_iso_utc());
    let bytes = serde_json::to_vec(cache).map_err(std::io::Error::other)?;
    write_atomic_bytes(file_path, &bytes)
}

/// Serialize concurrent updates to `quota-cache.json` across sources (matching JS `cacheWriteChain`).
/// Acquires the lock inside the blocking task so cancelling the awaiting future never releases it early.
pub async fn persist_source_to_cache(file_path: &Path, source_id: &str, quota: &SourceQuota) {
    let path_owned = file_path.to_path_buf();
    let source_owned = source_id.to_string();
    let mut quota_owned = quota.clone();
    quota_owned.cached = false;

    let _ = tokio::task::spawn_blocking(move || {
        let _guard = cache_write_lock()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut current = load_quota_cache(&path_owned);
        current.sources.insert(source_owned, quota_owned);
        let _ = save_quota_cache_atomic(&path_owned, &mut current);
    })
    .await;
}

pub fn is_cache_fresh(entry: Option<&SourceQuota>, ttl_ms: i64, now_ms: i64) -> bool {
    let Some(entry) = entry else {
        return false;
    };
    if entry.status != QuotaStatus::Ready || entry.fetched_at.is_empty() {
        return false;
    }
    let Some(fetched_ms) = parse_timestamp_str(&entry.fetched_at) else {
        return false;
    };
    now_ms.saturating_sub(fetched_ms) < ttl_ms
}

pub fn fallback_with_cache_locale(
    cached_entry: Option<&SourceQuota>,
    error_message: Option<&str>,
    locale: Locale,
) -> Option<SourceQuota> {
    let entry = cached_entry?;
    if entry.status != QuotaStatus::Ready {
        return None;
    }
    let mut cloned = entry.clone();
    localize_source_quota(&mut cloned, locale);
    cloned.cached = true;
    cloned.error_message = error_message
        .filter(|msg| !msg.is_empty())
        .map(|msg| append_cached_suffix(msg, locale));
    Some(cloned)
}

pub fn fallback_with_cache(
    cached_entry: Option<&SourceQuota>,
    error_message: Option<&str>,
) -> Option<SourceQuota> {
    fallback_with_cache_locale(cached_entry, error_message, Locale::Zh)
}

pub fn read_cached_quotas_at_with_locale(cache_path: &Path, locale: Locale) -> QuotaBatchResponse {
    let cache = load_quota_cache(cache_path);
    let mut sources = BTreeMap::new();
    for id in ["codex", "antigravity"] {
        if let Some(mut entry) = cache.sources.get(id).cloned() {
            localize_source_quota(&mut entry, locale);
            entry.cached = true;
            sources.insert(id.to_string(), entry);
        }
    }
    QuotaBatchResponse {
        updated_at: cache.updated_at,
        sources,
    }
}

pub fn read_cached_quotas_at(cache_path: &Path) -> QuotaBatchResponse {
    read_cached_quotas_at_with_locale(cache_path, Locale::Zh)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::quota::types::QuotaOrigin;

    fn sample_quota(id: &str, fetched_at: &str) -> SourceQuota {
        SourceQuota {
            id: id.to_string(),
            name: id.to_string(),
            status: QuotaStatus::Ready,
            origin: QuotaOrigin::Live,
            plan_type: None,
            fetched_at: fetched_at.to_string(),
            snapshot_at: None,
            groups: Vec::new(),
            extra: None,
            error_message: None,
            cached: false,
        }
    }

    #[test]
    fn quota_cache_load_recovers_from_corrupt_and_preserves_valid_sources() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("quota-cache.json");

        fs::write(&path, "{not json").expect("write");
        assert!(load_quota_cache(&path).sources.is_empty());

        let partial = serde_json::json!({
            "schemaVersion": 1,
            "updatedAt": "2026-12-26T08:00:00.000Z",
            "sources": {
                "codex": sample_quota("codex", "2026-12-26T08:00:00.000Z"),
                "antigravity": { "corrupt": true }
            }
        });
        fs::write(&path, serde_json::to_vec(&partial).expect("json")).expect("write");
        let loaded = load_quota_cache(&path);
        assert!(loaded.sources.contains_key("codex"));
        assert!(!loaded.sources.contains_key("antigravity"));
    }

    #[tokio::test]
    async fn concurrent_persist_source_to_cache_preserves_both_sources() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("quota-cache.json");
        let q1 = sample_quota("codex", "2026-12-26T08:00:00.000Z");
        let q2 = sample_quota("antigravity", "2026-12-26T08:00:01.000Z");

        tokio::join!(
            persist_source_to_cache(&path, "codex", &q1),
            persist_source_to_cache(&path, "antigravity", &q2)
        );

        let loaded = load_quota_cache(&path);
        assert!(loaded.sources.contains_key("codex"));
        assert!(loaded.sources.contains_key("antigravity"));
    }
}
