use serde::{Deserialize, Serialize};

use crate::core::quota::types::{QuotaBatchResponse, QuotaBucket, QuotaResponse, SourceQuota};

/// Supported UI/backend locales for TokenBoxes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
pub enum Locale {
    #[default]
    #[serde(rename = "zh-CN", alias = "zh", alias = "zh-Hans", alias = "zh-SG")]
    Zh,
    #[serde(rename = "en-US", alias = "en", alias = "en-GB", alias = "en-AU")]
    En,
}

impl Locale {
    /// Parse a BCP-47 / POSIX locale tag (e.g. `"en"`, `"en-US"`, `"en_GB.UTF-8"`, `"zh-CN"`).
    pub fn parse(raw: Option<&str>) -> Option<Self> {
        let trimmed = raw?.trim();
        if trimmed.is_empty() {
            return None;
        }
        let lower = trimmed.to_ascii_lowercase();
        let primary = lower
            .split(['-', '_', '.'])
            .next()
            .unwrap_or(lower.as_str());
        match primary {
            "en" | "english" => Some(Self::En),
            "zh" | "chinese" => Some(Self::Zh),
            _ => None,
        }
    }

    pub fn from_raw_or(raw: Option<&str>, fallback: Self) -> Self {
        Self::parse(raw).unwrap_or(fallback)
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Zh => "zh",
            Self::En => "en",
        }
    }

    pub fn as_bcp47(self) -> &'static str {
        match self {
            Self::Zh => "zh-CN",
            Self::En => "en-US",
        }
    }

    pub fn to_u8(self) -> u8 {
        match self {
            Self::Zh => 0,
            Self::En => 1,
        }
    }

    pub fn from_u8(val: u8) -> Self {
        if val == 1 {
            Self::En
        } else {
            Self::Zh
        }
    }

    pub fn resolve_setting(raw: &str, fallback: Self) -> Self {
        let trimmed = raw.trim();
        if trimmed.eq_ignore_ascii_case("auto") || trimmed.eq_ignore_ascii_case("system") {
            return detect_system_locale();
        }
        Self::from_raw_or(Some(trimmed), fallback)
    }
}

/// Detect the operating system UI language without pulling in extra dependencies.
/// Falls back to `Locale::Zh` when unset or unrecognized to match TokenBoxes' historical default.
pub fn detect_system_locale() -> Locale {
    #[cfg(target_os = "windows")]
    {
        #[link(name = "kernel32")]
        extern "system" {
            fn GetUserDefaultUILanguage() -> u16;
        }
        // Win32 LANGID primary language identifier occupies the lower 10 bits; LANG_CHINESE = 0x04.
        let lang_id = unsafe { GetUserDefaultUILanguage() };
        let primary = lang_id & 0x03ff;
        if primary == 0x04 {
            Locale::Zh
        } else {
            Locale::En
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        for key in ["LC_ALL", "LC_MESSAGES", "LANG"] {
            if let Ok(val) = std::env::var(key) {
                if let Some(locale) = Locale::parse(Some(&val)) {
                    return locale;
                }
            }
        }
        Locale::Zh
    }
}

// ---------------------------------------------------------------------------
// Tray & Usage strings
// ---------------------------------------------------------------------------

pub fn tray_toggle_label(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "显示 / 隐藏窗口",
        Locale::En => "Show / Hide Window",
    }
}

pub fn tray_quit_label(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "退出 TokenBoxes",
        Locale::En => "Quit TokenBoxes",
    }
}

pub fn zcode_read_error(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "Zcode 本地数据库读取失败",
        Locale::En => "Failed to read local Zcode database",
    }
}

pub fn usage_scan_task_failed(locale: Locale, err: &dyn std::fmt::Display) -> String {
    match locale {
        Locale::Zh => format!("用量扫描任务失败：{err}"),
        Locale::En => format!("Usage scan task failed: {err}"),
    }
}

// ---------------------------------------------------------------------------
// Quota labels, group names & fallback suffixes
// ---------------------------------------------------------------------------

const CACHED_SUFFIX_ZH: &str = "，当前展示上次缓存";
const CACHED_SUFFIX_EN: &str = ", showing cached data";
const CACHED_SUFFIX_EN_SENTENCE: &str = " Showing cached data.";

const SNAPSHOT_SUFFIX_ZH: &str = "，已回退本地会话快照";
const SNAPSHOT_SUFFIX_EN: &str = ", falling back to local session snapshot";
const SNAPSHOT_SUFFIX_EN_SENTENCE: &str = " Falling back to local session snapshot.";

fn strip_isolated_trailing_period(msg: &str) -> &str {
    match msg.strip_suffix('.') {
        Some(rest) if !rest.ends_with('.') => rest,
        _ => msg,
    }
}

pub fn append_cached_suffix(msg: &str, locale: Locale) -> String {
    match locale {
        Locale::Zh => format!("{}{CACHED_SUFFIX_ZH}", strip_isolated_trailing_period(msg)),
        Locale::En if msg.ends_with('.') => format!("{msg}{CACHED_SUFFIX_EN_SENTENCE}"),
        Locale::En => format!("{msg}{CACHED_SUFFIX_EN}"),
    }
}

pub fn append_snapshot_suffix(msg: &str, locale: Locale) -> String {
    match locale {
        Locale::Zh => format!(
            "{}{SNAPSHOT_SUFFIX_ZH}",
            strip_isolated_trailing_period(msg)
        ),
        Locale::En if msg.ends_with('.') => format!("{msg}{SNAPSHOT_SUFFIX_EN_SENTENCE}"),
        Locale::En => format!("{msg}{SNAPSHOT_SUFFIX_EN}"),
    }
}

pub fn quota_window_generic_label(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "配额窗口",
        Locale::En => "Quota window",
    }
}

pub fn codex_default_group_name(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "Codex 配额",
        Locale::En => "Codex Quota",
    }
}

pub fn codex_five_hour_label(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "5 小时窗口",
        Locale::En => "5-hour window",
    }
}

pub fn codex_weekly_label(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "7 天周窗口",
        Locale::En => "7-day weekly window",
    }
}

pub fn codex_days_label(days: u64, locale: Locale) -> String {
    match locale {
        Locale::Zh => format!("{days} 天窗口"),
        Locale::En => format!("{days}-day window"),
    }
}

pub fn codex_hours_label(hours: u64, locale: Locale) -> String {
    match locale {
        Locale::Zh => format!("{hours} 小时窗口"),
        Locale::En => format!("{hours}-hour window"),
    }
}

pub fn codex_minutes_label_int(minutes: u64, locale: Locale) -> String {
    match locale {
        Locale::Zh => format!("{minutes} 分钟窗口"),
        Locale::En => format!("{minutes}-minute window"),
    }
}

pub fn codex_minutes_label_f64(minutes: f64, locale: Locale) -> String {
    match locale {
        Locale::Zh => format!("{minutes} 分钟窗口"),
        Locale::En => format!("{minutes}-minute window"),
    }
}

pub fn codex_fallback_window_label(fallback_kind: &str, locale: Locale) -> &'static str {
    match (fallback_kind, locale) {
        ("primary", Locale::Zh) => "短周期窗口",
        ("primary", Locale::En) => "Short window",
        ("secondary", Locale::Zh) => "长周期窗口",
        ("secondary", Locale::En) => "Long window",
        (_, Locale::Zh) => "配额窗口",
        (_, Locale::En) => "Quota window",
    }
}

pub fn agy_default_group_name(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "模型组",
        Locale::En => "Model Group",
    }
}

pub fn agy_window_label(window_name: &str, locale: Locale) -> Option<&'static str> {
    match (window_name, locale) {
        ("5h", Locale::Zh) => Some("5 小时窗口"),
        ("5h", Locale::En) => Some("5-hour window"),
        ("weekly", Locale::Zh) => Some("每周窗口"),
        ("weekly", Locale::En) => Some("Weekly window"),
        _ => None,
    }
}

// ---------------------------------------------------------------------------
// Codex error / status messages
// ---------------------------------------------------------------------------

pub fn codex_spawn_failed(locale: Locale, err: &dyn std::fmt::Display) -> String {
    match locale {
        Locale::Zh => format!("无法启动 Codex 服务：{err}"),
        Locale::En => format!("Failed to start Codex service: {err}"),
    }
}

pub fn codex_init_send_failed(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "无法向 Codex 发送初始化请求",
        Locale::En => "Failed to send initialization request to Codex",
    }
}

pub fn codex_no_quota_returned(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "Codex 服务未返回配额信息",
        Locale::En => "Codex service returned no quota data",
    }
}

pub fn codex_init_failed(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "Codex 初始化失败",
        Locale::En => "Codex initialization failed",
    }
}

pub fn codex_channel_closed(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "Codex 通信通道已断开",
        Locale::En => "Codex communication channel closed",
    }
}

pub fn codex_read_failed(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "Codex 配额读取失败",
        Locale::En => "Failed to read Codex quota",
    }
}

pub fn codex_process_error(locale: Locale, err: &dyn std::fmt::Display) -> String {
    match locale {
        Locale::Zh => format!("Codex 进程异常：{err}"),
        Locale::En => format!("Codex process error: {err}"),
    }
}

pub fn codex_timeout(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "Codex 实时配额查询超时",
        Locale::En => "Codex live quota query timed out",
    }
}

pub fn codex_exit_failed(locale: Locale, code: &str) -> String {
    match locale {
        Locale::Zh => format!("Codex 配额查询失败（退出码 {code}）"),
        Locale::En => format!("Codex quota query failed (exit code {code})"),
    }
}

pub fn codex_binary_not_found(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "未检测到 Codex 可执行程序",
        Locale::En => "Codex executable not detected",
    }
}

pub fn codex_no_subscription_quota(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "当前 Codex 账号未返回订阅配额",
        Locale::En => "Current Codex account returned no subscription quota",
    }
}

pub fn codex_live_query_failed(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "Codex 实时配额查询失败",
        Locale::En => "Failed to fetch live Codex quota",
    }
}

pub fn codex_api_key_mode(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "当前为 API Key 按量模式，无 5 小时 / 周订阅配额窗口",
        Locale::En => "API Key pay-as-you-go mode has no 5-hour / weekly subscription quota window",
    }
}

pub fn codex_signed_out_short(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "Codex 当前尚未登录 ChatGPT 账号",
        Locale::En => "Codex is not signed in to a ChatGPT account",
    }
}

pub fn codex_signed_out_hint(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "Codex 尚未登录 ChatGPT 账号，登录后可查看实时配额",
        Locale::En => "Codex is not signed in to a ChatGPT account. Sign in to view live quota.",
    }
}

pub fn codex_quota_unreadable(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "未读取到 Codex 账户配额",
        Locale::En => "Could not read Codex account quota",
    }
}

pub fn codex_missing_client_and_logs(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "未检测到 Codex 客户端或本地记录",
        Locale::En => "Codex client or local logs not detected",
    }
}

// ---------------------------------------------------------------------------
// Antigravity error / status messages
// ---------------------------------------------------------------------------

pub fn agy_invalid_format(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "Antigravity CLI 返回格式异常",
        Locale::En => "Unexpected response format from Antigravity CLI",
    }
}

pub fn agy_not_logged_in(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "Antigravity CLI 未登录或登录已过期，请先运行 agy login",
        Locale::En => "Antigravity CLI is not signed in or login expired. Run agy login first.",
    }
}

pub fn agy_session_expired(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "Antigravity CLI 未登录或会话已过期，请先运行 agy login",
        Locale::En => "Antigravity CLI is not signed in or session expired. Run agy login first.",
    }
}

pub fn agy_query_failed(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "Antigravity 配额查询失败",
        Locale::En => "Failed to fetch Antigravity quota",
    }
}

pub fn agy_no_buckets(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "当前 Antigravity 账号未返回可展示的分段配额",
        Locale::En => "Current Antigravity account returned no quota buckets to display",
    }
}

pub fn agy_query_failed_check_network(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "Antigravity 配额查询失败，请确认网络和登录状态",
        Locale::En => "Failed to fetch Antigravity quota. Check your network and sign-in status.",
    }
}

pub fn agy_timeout(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "Antigravity 配额查询超时，请检查网络或代理设置",
        Locale::En => "Antigravity quota query timed out. Check your network or proxy settings.",
    }
}

pub fn agy_no_data(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "Antigravity CLI 未返回数据",
        Locale::En => "Antigravity CLI returned no data",
    }
}

pub fn agy_cli_not_found(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "未检测到 agy CLI",
        Locale::En => "agy CLI not detected",
    }
}

pub fn agy_cli_not_found_hint(locale: Locale) -> &'static str {
    match locale {
        Locale::Zh => "未检测到 agy CLI，安装并登录 Antigravity CLI 后可查看实时配额",
        Locale::En => {
            "agy CLI not detected. Install and sign in to Antigravity CLI to view live quota."
        }
    }
}

// ---------------------------------------------------------------------------
// Cache localization helpers (instant language switch for cached quotas)
// ---------------------------------------------------------------------------

const KNOWN_EXACT_MESSAGES: &[(&str, &str)] = &[
    (
        "无法向 Codex 发送初始化请求",
        "Failed to send initialization request to Codex",
    ),
    (
        "Codex 服务未返回配额信息",
        "Codex service returned no quota data",
    ),
    ("Codex 初始化失败", "Codex initialization failed"),
    ("Codex 通信通道已断开", "Codex communication channel closed"),
    ("Codex 配额读取失败", "Failed to read Codex quota"),
    ("Codex 实时配额查询超时", "Codex live quota query timed out"),
    ("未检测到 Codex 可执行程序", "Codex executable not detected"),
    (
        "当前 Codex 账号未返回订阅配额",
        "Current Codex account returned no subscription quota",
    ),
    ("Codex 实时配额查询失败", "Failed to fetch live Codex quota"),
    (
        "当前为 API Key 按量模式，无 5 小时 / 周订阅配额窗口",
        "API Key pay-as-you-go mode has no 5-hour / weekly subscription quota window",
    ),
    (
        "Codex 当前尚未登录 ChatGPT 账号",
        "Codex is not signed in to a ChatGPT account",
    ),
    (
        "Codex 尚未登录 ChatGPT 账号，登录后可查看实时配额",
        "Codex is not signed in to a ChatGPT account. Sign in to view live quota.",
    ),
    (
        "未读取到 Codex 账户配额",
        "Could not read Codex account quota",
    ),
    (
        "未检测到 Codex 客户端或本地记录",
        "Codex client or local logs not detected",
    ),
    (
        "Antigravity CLI 返回格式异常",
        "Unexpected response format from Antigravity CLI",
    ),
    (
        "Antigravity CLI 未登录或登录已过期，请先运行 agy login",
        "Antigravity CLI is not signed in or login expired. Run agy login first.",
    ),
    (
        "Antigravity CLI 未登录或会话已过期，请先运行 agy login",
        "Antigravity CLI is not signed in or session expired. Run agy login first.",
    ),
    (
        "Antigravity 配额查询失败",
        "Failed to fetch Antigravity quota",
    ),
    (
        "当前 Antigravity 账号未返回可展示的分段配额",
        "Current Antigravity account returned no quota buckets to display",
    ),
    (
        "Antigravity 配额查询失败，请确认网络和登录状态",
        "Failed to fetch Antigravity quota. Check your network and sign-in status.",
    ),
    (
        "Antigravity 配额查询超时，请检查网络或代理设置",
        "Antigravity quota query timed out. Check your network or proxy settings.",
    ),
    (
        "Antigravity CLI 未返回数据",
        "Antigravity CLI returned no data",
    ),
    ("未检测到 agy CLI", "agy CLI not detected"),
    (
        "未检测到 agy CLI，安装并登录 Antigravity CLI 后可查看实时配额",
        "agy CLI not detected. Install and sign in to Antigravity CLI to view live quota.",
    ),
    (
        "Zcode 本地数据库读取失败",
        "Failed to read local Zcode database",
    ),
];

fn localize_dynamic_prefix(base: &str, locale: Locale) -> Option<String> {
    let pairs: &[(&str, &str)] = &[
        ("无法启动 Codex 服务：", "Failed to start Codex service: "),
        ("Codex 进程异常：", "Codex process error: "),
        ("用量扫描任务失败：", "Usage scan task failed: "),
    ];
    for (zh_prefix, en_prefix) in pairs {
        if let Some(rest) = base.strip_prefix(zh_prefix) {
            return Some(match locale {
                Locale::Zh => base.to_string(),
                Locale::En => format!("{en_prefix}{rest}"),
            });
        }
        if let Some(rest) = base.strip_prefix(en_prefix) {
            return Some(match locale {
                Locale::Zh => format!("{zh_prefix}{rest}"),
                Locale::En => base.to_string(),
            });
        }
    }

    if let Some(code) = base
        .strip_prefix("Codex 配额查询失败（退出码 ")
        .and_then(|s| s.strip_suffix('）'))
    {
        return Some(codex_exit_failed(locale, code));
    }
    if let Some(code) = base
        .strip_prefix("Codex quota query failed (exit code ")
        .and_then(|s| s.strip_suffix(')'))
    {
        return Some(codex_exit_failed(locale, code));
    }

    None
}

pub fn localize_known_message(msg: &str, locale: Locale) -> String {
    let (base, suffix_kind) = if let Some(stripped) = msg.strip_suffix(CACHED_SUFFIX_ZH) {
        (stripped, Some(1u8))
    } else if let Some(stripped) = msg.strip_suffix(CACHED_SUFFIX_EN_SENTENCE) {
        (stripped, Some(1u8))
    } else if let Some(stripped) = msg.strip_suffix(CACHED_SUFFIX_EN) {
        (stripped, Some(1u8))
    } else if let Some(stripped) = msg.strip_suffix(SNAPSHOT_SUFFIX_ZH) {
        (stripped, Some(2u8))
    } else if let Some(stripped) = msg.strip_suffix(SNAPSHOT_SUFFIX_EN_SENTENCE) {
        (stripped, Some(2u8))
    } else if let Some(stripped) = msg.strip_suffix(SNAPSHOT_SUFFIX_EN) {
        (stripped, Some(2u8))
    } else {
        (msg, None)
    };

    let translated_base = KNOWN_EXACT_MESSAGES
        .iter()
        .find_map(|(zh, en)| {
            if base == *zh || base == *en {
                Some(match locale {
                    Locale::Zh => (*zh).to_string(),
                    Locale::En => (*en).to_string(),
                })
            } else {
                None
            }
        })
        .or_else(|| localize_dynamic_prefix(base, locale))
        .unwrap_or_else(|| base.to_string());

    match suffix_kind {
        Some(1) => append_cached_suffix(&translated_base, locale),
        Some(2) => append_snapshot_suffix(&translated_base, locale),
        _ => translated_base,
    }
}

fn localize_bucket_label(source_id: &str, bucket: &mut QuotaBucket, locale: Locale) {
    let cur = bucket.label.as_str();
    match cur {
        "5 小时窗口" | "5-hour window" => {
            bucket.label = codex_five_hour_label(locale).to_string();
            return;
        }
        "7 天周窗口" | "7-day weekly window" => {
            bucket.label = codex_weekly_label(locale).to_string();
            return;
        }
        "每周窗口" | "Weekly window" => {
            if let Some(lbl) = agy_window_label("weekly", locale) {
                bucket.label = lbl.to_string();
            }
            return;
        }
        "短周期窗口" | "Short window" => {
            bucket.label = codex_fallback_window_label("primary", locale).to_string();
            return;
        }
        "长周期窗口" | "Long window" => {
            bucket.label = codex_fallback_window_label("secondary", locale).to_string();
            return;
        }
        "配额窗口" | "Quota window" => {
            bucket.label = quota_window_generic_label(locale).to_string();
            return;
        }
        _ => {}
    }

    if source_id != "codex" {
        return;
    }

    if let Some(n) = cur
        .strip_suffix(" 天窗口")
        .or_else(|| cur.strip_suffix("-day window"))
        .and_then(|s| s.parse::<u64>().ok())
    {
        bucket.label = codex_days_label(n, locale);
        return;
    }
    if let Some(n) = cur
        .strip_suffix(" 小时窗口")
        .or_else(|| cur.strip_suffix("-hour window"))
        .and_then(|s| s.parse::<u64>().ok())
    {
        bucket.label = codex_hours_label(n, locale);
        return;
    }
    if let Some(raw_min) = cur
        .strip_suffix(" 分钟窗口")
        .or_else(|| cur.strip_suffix("-minute window"))
    {
        if let Ok(n) = raw_min.parse::<u64>() {
            bucket.label = codex_minutes_label_int(n, locale);
        } else if let Ok(f) = raw_min.parse::<f64>() {
            if f.is_finite() {
                bucket.label = codex_minutes_label_f64(f, locale);
            }
        }
    }
}

/// Re-localize known generated labels, default group names, and built-in messages in a `SourceQuota`
/// so language switches take effect immediately even on entries loaded from `quota-cache.json`.
pub fn localize_source_quota(quota: &mut SourceQuota, locale: Locale) {
    let source_id = quota.id.clone();
    for group in &mut quota.groups {
        if group.name == "Codex 配额" || group.name == "Codex Quota" {
            group.name = codex_default_group_name(locale).to_string();
        } else if group.name == "模型组" || group.name == "Model Group" {
            group.name = agy_default_group_name(locale).to_string();
        }
        for bucket in &mut group.buckets {
            localize_bucket_label(&source_id, bucket, locale);
        }
    }
    if let Some(ref msg) = quota.error_message {
        quota.error_message = Some(localize_known_message(msg, locale));
    }
}

pub fn localize_quota_batch(batch: &mut QuotaBatchResponse, locale: Locale) {
    for quota in batch.sources.values_mut() {
        localize_source_quota(quota, locale);
    }
}

pub fn localize_quota_response(resp: &mut QuotaResponse, locale: Locale) {
    match resp {
        QuotaResponse::Batch(batch) => localize_quota_batch(batch, locale),
        QuotaResponse::Single(Some(quota)) => localize_source_quota(quota, locale),
        QuotaResponse::Single(None) => {}
    }
}

pub fn localize_usage_report(report: &mut crate::core::types::UsageReport, locale: Locale) {
    for product in &mut report.products {
        if let Some(ref msg) = product.error_message {
            product.error_message = Some(localize_known_message(msg, locale));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::quota::types::{QuotaGroup, QuotaOrigin, QuotaStatus, QuotaWindow};

    #[test]
    fn locale_parse_handles_common_tags() {
        assert_eq!(Locale::parse(Some("en")), Some(Locale::En));
        assert_eq!(Locale::parse(Some("en-US")), Some(Locale::En));
        assert_eq!(Locale::parse(Some("en_GB.UTF-8")), Some(Locale::En));
        assert_eq!(Locale::parse(Some("zh")), Some(Locale::Zh));
        assert_eq!(Locale::parse(Some("zh-CN")), Some(Locale::Zh));
        assert_eq!(Locale::parse(Some("zh_Hans")), Some(Locale::Zh));
        assert_eq!(Locale::parse(Some("ja-JP")), None);
        assert_eq!(Locale::parse(None), None);
        assert_eq!(Locale::from_raw_or(Some("fr"), Locale::En), Locale::En);
        assert_eq!(Locale::from_raw_or(None, Locale::Zh), Locale::Zh);
    }

    #[test]
    fn localize_source_quota_translates_cached_zh_to_en_and_back() {
        let mut quota = SourceQuota {
            id: "codex".to_string(),
            name: "Codex".to_string(),
            status: QuotaStatus::Ready,
            origin: QuotaOrigin::Snapshot,
            plan_type: None,
            fetched_at: "2026-12-29T00:00:00.000Z".to_string(),
            snapshot_at: None,
            groups: vec![QuotaGroup {
                id: "codex".to_string(),
                name: "Codex 配额".to_string(),
                subtitle: None,
                buckets: vec![
                    QuotaBucket {
                        id: "codex-primary".to_string(),
                        label: "5 小时窗口".to_string(),
                        window: QuotaWindow::FiveHour,
                        window_minutes: Some(300),
                        remaining_percent: 80.0,
                        used_percent: 20.0,
                        resets_at: None,
                        description: None,
                    },
                    QuotaBucket {
                        id: "codex-secondary".to_string(),
                        label: "3 天窗口".to_string(),
                        window: QuotaWindow::Other,
                        window_minutes: Some(4320),
                        remaining_percent: 50.0,
                        used_percent: 50.0,
                        resets_at: None,
                        description: None,
                    },
                    QuotaBucket {
                        id: "custom".to_string(),
                        label: "Custom Bucket".to_string(),
                        window: QuotaWindow::Other,
                        window_minutes: None,
                        remaining_percent: 100.0,
                        used_percent: 0.0,
                        resets_at: None,
                        description: None,
                    },
                ],
            }],
            extra: None,
            error_message: Some("Codex 实时配额查询超时，已回退本地会话快照".to_string()),
            cached: true,
        };

        localize_source_quota(&mut quota, Locale::En);
        assert_eq!(quota.groups[0].name, "Codex Quota");
        assert_eq!(quota.groups[0].buckets[0].label, "5-hour window");
        assert_eq!(quota.groups[0].buckets[1].label, "3-day window");
        assert_eq!(quota.groups[0].buckets[2].label, "Custom Bucket");
        assert_eq!(
            quota.error_message.as_deref(),
            Some("Codex live quota query timed out, falling back to local session snapshot")
        );

        localize_source_quota(&mut quota, Locale::Zh);
        assert_eq!(quota.groups[0].name, "Codex 配额");
        assert_eq!(quota.groups[0].buckets[0].label, "5 小时窗口");
        assert_eq!(quota.groups[0].buckets[1].label, "3 天窗口");
        assert_eq!(
            quota.error_message.as_deref(),
            Some("Codex 实时配额查询超时，已回退本地会话快照")
        );
    }

    #[test]
    fn localize_known_message_handles_dynamic_and_unknown_messages() {
        assert_eq!(
            localize_known_message("Codex 配额查询失败（退出码 137）", Locale::En),
            "Codex quota query failed (exit code 137)"
        );
        assert_eq!(
            localize_known_message("Codex quota query failed (exit code 137)", Locale::Zh),
            "Codex 配额查询失败（退出码 137）"
        );
        assert_eq!(
            localize_known_message("raw CLI error: rate limited", Locale::Zh),
            "raw CLI error: rate limited"
        );
        assert_eq!(
            localize_known_message(
                "Antigravity 配额查询超时，请检查网络或代理设置，当前展示上次缓存",
                Locale::En
            ),
            "Antigravity quota query timed out. Check your network or proxy settings. Showing cached data."
        );
        assert_eq!(
            localize_known_message(
                "Antigravity quota query timed out. Check your network or proxy settings. Showing cached data.",
                Locale::Zh
            ),
            "Antigravity 配额查询超时，请检查网络或代理设置，当前展示上次缓存"
        );
        assert_eq!(
            localize_known_message("Connection reset. Showing cached data.", Locale::Zh),
            "Connection reset，当前展示上次缓存"
        );
        assert_eq!(
            localize_known_message(agy_not_logged_in(Locale::En), Locale::Zh),
            agy_not_logged_in(Locale::Zh)
        );
        assert_eq!(
            localize_known_message(agy_session_expired(Locale::En), Locale::Zh),
            agy_session_expired(Locale::Zh)
        );
    }

    #[test]
    fn locale_atomic_and_setting_helpers_work() {
        assert_eq!(Locale::from_u8(Locale::Zh.to_u8()), Locale::Zh);
        assert_eq!(Locale::from_u8(Locale::En.to_u8()), Locale::En);
        assert_eq!(Locale::from_u8(99), Locale::Zh);

        assert_eq!(Locale::resolve_setting("en-US", Locale::Zh), Locale::En);
        assert_eq!(Locale::resolve_setting("zh", Locale::En), Locale::Zh);
        let detected = detect_system_locale();
        assert_eq!(Locale::resolve_setting("auto", Locale::En), detected);
        assert_eq!(Locale::resolve_setting("SYSTEM", Locale::Zh), detected);
        assert_eq!(Locale::resolve_setting("unknown", Locale::En), Locale::En);
    }

    #[test]
    fn localize_usage_report_and_agy_entries() {
        use crate::core::types::{ProductReport, ProductStatus, UsageReport};
        use std::collections::BTreeMap;

        let mut report = UsageReport {
            range_start: "2026-12-29".to_string(),
            range_end: "2026-12-29".to_string(),
            products: vec![ProductReport {
                id: "zcode".to_string(),
                name: "Zcode".to_string(),
                status: ProductStatus::Error,
                source_present: true,
                error_message: Some("Zcode 本地数据库读取失败".to_string()),
                days: BTreeMap::new(),
            }],
            pricing: BTreeMap::new(),
        };
        localize_usage_report(&mut report, Locale::En);
        assert_eq!(
            report.products[0].error_message.as_deref(),
            Some("Failed to read local Zcode database")
        );
        localize_usage_report(&mut report, Locale::Zh);
        assert_eq!(
            report.products[0].error_message.as_deref(),
            Some("Zcode 本地数据库读取失败")
        );

        let mut agy = SourceQuota {
            id: "antigravity".to_string(),
            name: "Antigravity".to_string(),
            status: QuotaStatus::Ready,
            origin: QuotaOrigin::Live,
            plan_type: None,
            fetched_at: "2026-12-29T00:00:00.000Z".to_string(),
            snapshot_at: None,
            groups: vec![QuotaGroup {
                id: "g".to_string(),
                name: "模型组".to_string(),
                subtitle: None,
                buckets: vec![QuotaBucket {
                    id: "w".to_string(),
                    label: "每周窗口".to_string(),
                    window: QuotaWindow::Weekly,
                    window_minutes: Some(10_080),
                    remaining_percent: 50.0,
                    used_percent: 50.0,
                    resets_at: None,
                    description: None,
                }],
            }],
            extra: None,
            error_message: None,
            cached: false,
        };
        localize_source_quota(&mut agy, Locale::En);
        assert_eq!(agy.groups[0].name, "Model Group");
        assert_eq!(agy.groups[0].buckets[0].label, "Weekly window");
        localize_source_quota(&mut agy, Locale::Zh);
        assert_eq!(agy.groups[0].name, "模型组");
        assert_eq!(agy.groups[0].buckets[0].label, "每周窗口");
    }
}
