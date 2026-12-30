pub mod antigravity;
pub mod cache;
pub mod codex;
pub mod discover;
pub mod types;

use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::{Arc, Mutex as StdMutex, OnceLock};

use chrono::Utc;
use tokio::sync::watch;

use crate::core::i18n::{localize_quota_response, Locale};
use crate::core::quota::antigravity::{fetch_antigravity_quota, AgyFetchParams, AGY_TIMEOUT_MS};
use crate::core::quota::cache::{read_cached_quotas_at_with_locale, DEFAULT_QUOTA_CACHE_TTL_MS};
use crate::core::quota::codex::{fetch_codex_quota, CodexFetchParams, CODEX_TIMEOUT_MS};
use crate::core::quota::discover::QuotaEnv;
use crate::core::quota::types::{
    QuotaBatchResponse, QuotaQueryOptions, QuotaResponse, QuotaSourceFilter,
};
use crate::core::time_util::now_iso_utc;

#[derive(Debug, Clone)]
pub struct QuotaFetchConfig {
    pub env: QuotaEnv,
    pub cache_path: PathBuf,
    pub ttl_ms: i64,
    pub now_ms: Option<i64>,
    pub codex_timeout_ms: u64,
    pub agy_timeout_ms: u64,
    pub locale: Locale,
}

impl QuotaFetchConfig {
    pub fn from_process() -> Self {
        let env = QuotaEnv::from_process();
        let cache_path = env.resolve_cache_path();
        Self {
            env,
            cache_path,
            ttl_ms: DEFAULT_QUOTA_CACHE_TTL_MS,
            now_ms: None,
            codex_timeout_ms: CODEX_TIMEOUT_MS,
            agy_timeout_ms: AGY_TIMEOUT_MS,
            // Default to Chinese for deterministic parity tests; Tauri shell overrides from AppState.
            locale: Locale::Zh,
        }
    }
}

#[derive(Debug, Clone)]
enum SlotState {
    Pending,
    Ready(Arc<QuotaResponse>),
    Aborted,
}

struct InFlightEntry {
    id: u64,
    rx: watch::Receiver<SlotState>,
}

/// Coordinates concurrent `fetch_quota` calls so identical `(source, force)` requests share
/// one in-flight execution, matching Electron's `inFlightQuotas` map in `electron/main.cjs`.
/// Uses `tokio::sync::watch` + a `Drop` guard so waiters never suffer lost wakeups and
/// owner cancellation/panic cleanly unblocks waiters to retry.
pub struct QuotaCoordinator {
    in_flight: Arc<StdMutex<HashMap<String, InFlightEntry>>>,
    next_id: std::sync::atomic::AtomicU64,
}

impl Default for QuotaCoordinator {
    fn default() -> Self {
        Self::new()
    }
}

struct InFlightGuard {
    in_flight: Arc<StdMutex<HashMap<String, InFlightEntry>>>,
    key: String,
    id: u64,
    tx: Option<watch::Sender<SlotState>>,
}

impl InFlightGuard {
    fn complete(mut self, response: Arc<QuotaResponse>) {
        if let Ok(mut map) = self.in_flight.lock() {
            if map.get(&self.key).is_some_and(|e| e.id == self.id) {
                map.remove(&self.key);
            }
        }
        if let Some(tx) = self.tx.take() {
            let _ = tx.send(SlotState::Ready(response));
        }
    }
}

impl Drop for InFlightGuard {
    fn drop(&mut self) {
        if let Some(tx) = self.tx.take() {
            if let Ok(mut map) = self.in_flight.lock() {
                if map.get(&self.key).is_some_and(|e| e.id == self.id) {
                    map.remove(&self.key);
                }
            }
            let _ = tx.send(SlotState::Aborted);
        }
    }
}

static GLOBAL_COORDINATOR: OnceLock<QuotaCoordinator> = OnceLock::new();

pub fn global_quota_coordinator() -> &'static QuotaCoordinator {
    GLOBAL_COORDINATOR.get_or_init(QuotaCoordinator::new)
}

impl QuotaCoordinator {
    pub fn new() -> Self {
        Self {
            in_flight: Arc::new(StdMutex::new(HashMap::new())),
            next_id: std::sync::atomic::AtomicU64::new(1),
        }
    }

    pub async fn fetch(
        &self,
        options: &QuotaQueryOptions,
        config: &QuotaFetchConfig,
    ) -> QuotaResponse {
        let source = options.normalized_source();
        let effective_locale = options.resolved_locale(config.locale);
        if options.cache_only {
            return read_cache_only(source, &config.cache_path, effective_locale);
        }

        let dedup_key = format!(
            "{}:{}:{}",
            config.cache_path.to_string_lossy(),
            source.as_str(),
            if options.force { "force" } else { "auto" }
        );

        let mut effective_config = config.clone();
        effective_config.locale = effective_locale;

        let mut resp = self
            .run_deduped(dedup_key, || {
                fetch_quota_uncached(source, options.force, &effective_config)
            })
            .await;
        localize_quota_response(&mut resp, effective_locale);
        resp
    }

    async fn run_deduped<F, Fut>(&self, dedup_key: String, runner: F) -> QuotaResponse
    where
        F: Fn() -> Fut,
        Fut: std::future::Future<Output = QuotaResponse>,
    {
        loop {
            let maybe_waiter = {
                let mut map = self
                    .in_flight
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                if let Some(existing) = map.get(&dedup_key) {
                    Ok(existing.rx.clone())
                } else {
                    let id = self
                        .next_id
                        .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    let (tx, rx) = watch::channel(SlotState::Pending);
                    map.insert(dedup_key.clone(), InFlightEntry { id, rx });
                    Err(InFlightGuard {
                        in_flight: Arc::clone(&self.in_flight),
                        key: dedup_key.clone(),
                        id,
                        tx: Some(tx),
                    })
                }
            };

            match maybe_waiter {
                Ok(mut rx) => loop {
                    let state = rx.borrow().clone();
                    match state {
                        SlotState::Ready(resp) => return (*resp).clone(),
                        SlotState::Aborted => break,
                        SlotState::Pending => {
                            if rx.changed().await.is_err() {
                                break;
                            }
                        }
                    }
                },
                Err(guard) => {
                    let response = Arc::new(runner().await);
                    guard.complete(Arc::clone(&response));
                    return (*response).clone();
                }
            }
        }
    }
}

fn read_cache_only(
    source: QuotaSourceFilter,
    cache_path: &std::path::Path,
    locale: Locale,
) -> QuotaResponse {
    let cached = read_cached_quotas_at_with_locale(cache_path, locale);
    match source {
        QuotaSourceFilter::Codex => QuotaResponse::Single(cached.sources.get("codex").cloned()),
        QuotaSourceFilter::Antigravity => {
            QuotaResponse::Single(cached.sources.get("antigravity").cloned())
        }
        QuotaSourceFilter::All => QuotaResponse::Batch(cached),
    }
}

async fn fetch_quota_uncached(
    source: QuotaSourceFilter,
    force: bool,
    config: &QuotaFetchConfig,
) -> QuotaResponse {
    let now_ms = config
        .now_ms
        .unwrap_or_else(|| Utc::now().timestamp_millis());

    let codex_params = CodexFetchParams {
        force,
        env: &config.env,
        cache_path: &config.cache_path,
        ttl_ms: config.ttl_ms,
        now_ms,
        timeout_ms: config.codex_timeout_ms,
        locale: config.locale,
    };
    let agy_params = AgyFetchParams {
        force,
        env: &config.env,
        cache_path: &config.cache_path,
        ttl_ms: config.ttl_ms,
        now_ms,
        timeout_ms: config.agy_timeout_ms,
        locale: config.locale,
    };

    match source {
        QuotaSourceFilter::Codex => {
            QuotaResponse::Single(Some(fetch_codex_quota(&codex_params).await))
        }
        QuotaSourceFilter::Antigravity => {
            QuotaResponse::Single(Some(fetch_antigravity_quota(&agy_params).await))
        }
        QuotaSourceFilter::All => {
            let (codex, antigravity) = tokio::join!(
                fetch_codex_quota(&codex_params),
                fetch_antigravity_quota(&agy_params)
            );
            let mut sources = BTreeMap::new();
            sources.insert("codex".to_string(), codex);
            sources.insert("antigravity".to_string(), antigravity);
            QuotaResponse::Batch(QuotaBatchResponse {
                updated_at: Some(now_iso_utc()),
                sources,
            })
        }
    }
}

/// Top-level entry point using default process environment and global in-flight deduplication.
pub async fn fetch_quota(options: QuotaQueryOptions) -> QuotaResponse {
    let config = QuotaFetchConfig::from_process();
    global_quota_coordinator().fetch(&options, &config).await
}

/// Entry point with explicit `QuotaFetchConfig` (useful for tests and parity verification).
pub async fn fetch_quota_with(
    options: QuotaQueryOptions,
    config: &QuotaFetchConfig,
) -> QuotaResponse {
    global_quota_coordinator().fetch(&options, config).await
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::Duration;

    use super::*;

    #[tokio::test]
    async fn coordinator_recovers_waiter_when_owner_future_is_cancelled() {
        let coord = Arc::new(QuotaCoordinator::new());
        let calls = Arc::new(AtomicUsize::new(0));

        let coord1 = Arc::clone(&coord);
        let calls1 = Arc::clone(&calls);
        let owner_handle = tokio::spawn(async move {
            coord1
                .run_deduped("k".to_string(), || {
                    let c = Arc::clone(&calls1);
                    async move {
                        c.fetch_add(1, Ordering::SeqCst);
                        tokio::time::sleep(Duration::from_secs(10)).await;
                        QuotaResponse::Single(None)
                    }
                })
                .await
        });

        // Give owner a moment to register in-flight entry.
        tokio::time::sleep(Duration::from_millis(25)).await;

        let coord2 = Arc::clone(&coord);
        let calls2 = Arc::clone(&calls);
        let waiter_handle = tokio::spawn(async move {
            coord2
                .run_deduped("k".to_string(), || {
                    let c = Arc::clone(&calls2);
                    async move {
                        c.fetch_add(1, Ordering::SeqCst);
                        QuotaResponse::Batch(QuotaBatchResponse {
                            updated_at: Some("recovered".to_string()),
                            sources: BTreeMap::new(),
                        })
                    }
                })
                .await
        });

        tokio::time::sleep(Duration::from_millis(25)).await;
        // Cancel owner mid-flight: Drop guard must abort slot and unblock waiter.
        owner_handle.abort();

        let res = tokio::time::timeout(Duration::from_secs(2), waiter_handle)
            .await
            .expect("waiter must not hang")
            .expect("join ok");
        match res {
            QuotaResponse::Batch(b) => assert_eq!(b.updated_at.as_deref(), Some("recovered")),
            other => panic!("unexpected response: {other:?}"),
        }
        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn cache_only_localizes_stored_quota_entry() {
        use crate::core::quota::cache::persist_source_to_cache;
        use crate::core::quota::types::{
            QuotaBucket, QuotaGroup, QuotaOrigin, QuotaStatus, QuotaWindow, SourceQuota,
        };

        let dir = tempfile::tempdir().expect("tempdir");
        let cache_path = dir.path().join("quota-cache.json");
        let entry = SourceQuota {
            id: "codex".to_string(),
            name: "Codex".to_string(),
            status: QuotaStatus::Ready,
            origin: QuotaOrigin::Live,
            plan_type: None,
            fetched_at: "2026-12-29T00:00:00.000Z".to_string(),
            snapshot_at: None,
            groups: vec![QuotaGroup {
                id: "codex".to_string(),
                name: "Codex 配额".to_string(),
                subtitle: None,
                buckets: vec![QuotaBucket {
                    id: "codex-primary".to_string(),
                    label: "5 小时窗口".to_string(),
                    window: QuotaWindow::FiveHour,
                    window_minutes: Some(300),
                    remaining_percent: 90.0,
                    used_percent: 10.0,
                    resets_at: None,
                    description: None,
                }],
            }],
            extra: None,
            error_message: None,
            cached: false,
        };
        persist_source_to_cache(&cache_path, "codex", &entry).await;

        let config = QuotaFetchConfig {
            env: QuotaEnv::for_test(dir.path().to_path_buf(), BTreeMap::new()),
            cache_path,
            ttl_ms: DEFAULT_QUOTA_CACHE_TTL_MS,
            now_ms: None,
            codex_timeout_ms: CODEX_TIMEOUT_MS,
            agy_timeout_ms: AGY_TIMEOUT_MS,
            locale: Locale::Zh,
        };
        let coord = QuotaCoordinator::new();
        let en = coord
            .fetch(
                &QuotaQueryOptions {
                    source: Some("codex".to_string()),
                    force: false,
                    cache_only: true,
                    lang: None,
                    locale: Some("en-US".to_string()),
                },
                &config,
            )
            .await;
        match en {
            QuotaResponse::Single(Some(q)) => {
                assert!(q.cached);
                assert_eq!(q.groups[0].name, "Codex Quota");
                assert_eq!(q.groups[0].buckets[0].label, "5-Hour Window");
            }
            other => panic!("unexpected response: {other:?}"),
        }
        // Also verify `lang` takes precedence over `locale`.
        let zh_via_lang = coord
            .fetch(
                &QuotaQueryOptions {
                    source: Some("codex".to_string()),
                    force: false,
                    cache_only: true,
                    lang: Some("zh-CN".to_string()),
                    locale: Some("en".to_string()),
                },
                &config,
            )
            .await;
        match zh_via_lang {
            QuotaResponse::Single(Some(q)) => {
                assert_eq!(q.groups[0].name, "Codex 配额");
                assert_eq!(q.groups[0].buckets[0].label, "5 小时窗口");
            }
            other => panic!("unexpected response: {other:?}"),
        }
        // Blank/whitespace `lang` must fall back to `locale`.
        let en_blank_lang = coord
            .fetch(
                &QuotaQueryOptions {
                    source: Some("codex".to_string()),
                    force: false,
                    cache_only: true,
                    lang: Some("   ".to_string()),
                    locale: Some("en".to_string()),
                },
                &config,
            )
            .await;
        match en_blank_lang {
            QuotaResponse::Single(Some(q)) => {
                assert_eq!(q.groups[0].name, "Codex Quota");
                assert_eq!(q.groups[0].buckets[0].label, "5-Hour Window");
            }
            other => panic!("unexpected response: {other:?}"),
        }
    }

    #[tokio::test]
    async fn concurrent_dedup_localizes_each_waiter_independently() {
        use crate::core::quota::types::{
            QuotaBucket, QuotaGroup, QuotaOrigin, QuotaStatus, QuotaWindow, SourceQuota,
        };

        let coord = Arc::new(QuotaCoordinator::new());
        let calls = Arc::new(AtomicUsize::new(0));

        let shared_runner = || {
            let c = Arc::clone(&calls);
            async move {
                c.fetch_add(1, Ordering::SeqCst);
                tokio::time::sleep(Duration::from_millis(60)).await;
                QuotaResponse::Single(Some(SourceQuota {
                    id: "codex".to_string(),
                    name: "Codex".to_string(),
                    status: QuotaStatus::Ready,
                    origin: QuotaOrigin::Live,
                    plan_type: None,
                    fetched_at: "2026-12-29T00:00:00.000Z".to_string(),
                    snapshot_at: None,
                    groups: vec![QuotaGroup {
                        id: "codex".to_string(),
                        name: "Codex 配额".to_string(),
                        subtitle: None,
                        buckets: vec![QuotaBucket {
                            id: "codex-primary".to_string(),
                            label: "5 小时窗口".to_string(),
                            window: QuotaWindow::FiveHour,
                            window_minutes: Some(300),
                            remaining_percent: 80.0,
                            used_percent: 20.0,
                            resets_at: None,
                            description: None,
                        }],
                    }],
                    extra: None,
                    error_message: None,
                    cached: false,
                }))
            }
        };

        let (mut r_zh, mut r_en) = tokio::join!(
            coord.run_deduped("shared".to_string(), shared_runner),
            coord.run_deduped("shared".to_string(), shared_runner),
        );
        localize_quota_response(&mut r_zh, Locale::Zh);
        localize_quota_response(&mut r_en, Locale::En);

        assert_eq!(calls.load(Ordering::SeqCst), 1);
        match (r_zh, r_en) {
            (QuotaResponse::Single(Some(zh)), QuotaResponse::Single(Some(en))) => {
                assert_eq!(zh.groups[0].name, "Codex 配额");
                assert_eq!(zh.groups[0].buckets[0].label, "5 小时窗口");
                assert_eq!(en.groups[0].name, "Codex Quota");
                assert_eq!(en.groups[0].buckets[0].label, "5-Hour Window");
            }
            other => panic!("unexpected responses: {other:?}"),
        }
    }
}
