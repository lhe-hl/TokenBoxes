pub mod core;

use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering};
use std::sync::{Arc, Mutex as StdMutex};

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::PageLoadEvent;
use tauri::{
    AppHandle, Manager, State, Theme, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tokio::sync::watch;

use crate::core::i18n::{
    detect_system_locale, localize_known_message, localize_usage_report, tray_quit_label,
    tray_toggle_label, usage_scan_task_failed, Locale,
};
use crate::core::quota::types::{QuotaQueryOptions, QuotaResponse};
use crate::core::quota::{QuotaCoordinator, QuotaFetchConfig};
use crate::core::types::UsageReport;
use crate::core::usage::run_scan_locale;

const MAIN_WINDOW_LABEL: &str = "main";
const TRAY_ID: &str = "tokenboxes-tray";
const MENU_TOGGLE_ID: &str = "toggle";
const MENU_QUIT_ID: &str = "quit";

#[derive(Debug, Clone)]
enum ScanSlotState {
    Pending,
    Ready(Result<Arc<UsageReport>, String>),
    Aborted,
}

struct ActiveScan {
    id: u64,
    rx: watch::Receiver<ScanSlotState>,
}

/// Cancel-safe in-flight deduplicator for `widget_week` usage scans,
/// matching Electron's `inFlightScan` in `electron/main.cjs`.
pub struct UsageScanCoordinator {
    active: Arc<StdMutex<Option<ActiveScan>>>,
    next_id: AtomicU64,
}

impl Default for UsageScanCoordinator {
    fn default() -> Self {
        Self::new()
    }
}

struct ScanGuard {
    active: Arc<StdMutex<Option<ActiveScan>>>,
    id: u64,
    tx: Option<watch::Sender<ScanSlotState>>,
}

impl ScanGuard {
    fn complete(mut self, result: Result<Arc<UsageReport>, String>) {
        {
            let mut slot = self
                .active
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if slot.as_ref().is_some_and(|cur| cur.id == self.id) {
                *slot = None;
            }
        }
        if let Some(tx) = self.tx.take() {
            let _ = tx.send(ScanSlotState::Ready(result));
        }
    }
}

impl Drop for ScanGuard {
    fn drop(&mut self) {
        if let Some(tx) = self.tx.take() {
            {
                let mut slot = self
                    .active
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                if slot.as_ref().is_some_and(|cur| cur.id == self.id) {
                    *slot = None;
                }
            }
            let _ = tx.send(ScanSlotState::Aborted);
        }
    }
}

impl UsageScanCoordinator {
    pub fn new() -> Self {
        Self {
            active: Arc::new(StdMutex::new(None)),
            next_id: AtomicU64::new(1),
        }
    }

    pub async fn run_with<F>(&self, scan_fn: F) -> Result<UsageReport, String>
    where
        F: Fn() -> UsageReport + Send + Sync + Clone + 'static,
    {
        loop {
            let maybe_waiter = {
                let mut slot = self
                    .active
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                if let Some(existing) = slot.as_ref() {
                    Ok(existing.rx.clone())
                } else {
                    let id = self.next_id.fetch_add(1, Ordering::Relaxed);
                    let (tx, rx) = watch::channel(ScanSlotState::Pending);
                    *slot = Some(ActiveScan { id, rx });
                    Err(ScanGuard {
                        active: Arc::clone(&self.active),
                        id,
                        tx: Some(tx),
                    })
                }
            };

            match maybe_waiter {
                Ok(mut rx) => loop {
                    let state = rx.borrow().clone();
                    match state {
                        ScanSlotState::Ready(Ok(report)) => return Ok((*report).clone()),
                        ScanSlotState::Ready(Err(err)) => return Err(err),
                        ScanSlotState::Aborted => break,
                        ScanSlotState::Pending => {
                            if rx.changed().await.is_err() {
                                break;
                            }
                        }
                    }
                },
                Err(guard) => {
                    let task_fn = scan_fn.clone();
                    let result = tokio::task::spawn_blocking(task_fn)
                        .await
                        .map(Arc::new)
                        .map_err(|err| usage_scan_task_failed(Locale::Zh, &err));
                    guard.complete(result.clone());
                    return result.map(|arc| (*arc).clone());
                }
            }
        }
    }
}

struct TrayMenuItems {
    toggle: MenuItem<tauri::Wry>,
    quit: MenuItem<tauri::Wry>,
}

struct AppState {
    usage_coordinator: UsageScanCoordinator,
    quota_coordinator: QuotaCoordinator,
    locale: AtomicU8,
    tray_items: StdMutex<Option<TrayMenuItems>>,
    tray_update_lock: tokio::sync::Mutex<()>,
}

impl AppState {
    fn new(initial_locale: Locale) -> Self {
        Self {
            usage_coordinator: UsageScanCoordinator::new(),
            quota_coordinator: QuotaCoordinator::new(),
            locale: AtomicU8::new(initial_locale.to_u8()),
            tray_items: StdMutex::new(None),
            tray_update_lock: tokio::sync::Mutex::new(()),
        }
    }

    fn current_locale(&self) -> Locale {
        Locale::from_u8(self.locale.load(Ordering::Relaxed))
    }

    fn set_locale(&self, locale: Locale) {
        self.locale.store(locale.to_u8(), Ordering::Relaxed);
    }

    fn set_tray_items(&self, toggle: MenuItem<tauri::Wry>, quit: MenuItem<tauri::Wry>) {
        let mut guard = self
            .tray_items
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *guard = Some(TrayMenuItems { toggle, quit });
    }

    fn tray_items(&self) -> Option<(MenuItem<tauri::Wry>, MenuItem<tauri::Wry>)> {
        let guard = self
            .tray_items
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        guard
            .as_ref()
            .map(|items| (items.toggle.clone(), items.quit.clone()))
    }
}

impl Default for AppState {
    fn default() -> Self {
        Self::new(detect_system_locale())
    }
}

fn show_and_focus_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn toggle_window_visibility(app: &AppHandle) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
        return;
    };
    let is_visible = window.is_visible().unwrap_or(false);
    let is_minimized = window.is_minimized().unwrap_or(false);
    if is_visible && !is_minimized {
        let _ = window.hide();
    } else {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn apply_window_material(window: &WebviewWindow) {
    #[cfg(target_os = "windows")]
    {
        if window_vibrancy::apply_acrylic(window, Some((0, 0, 0, 0))).is_err() {
            let _ = window_vibrancy::apply_mica(window, None);
        }
    }
    #[cfg(target_os = "macos")]
    {
        let _ = window_vibrancy::apply_vibrancy(
            window,
            window_vibrancy::NSVisualEffectMaterial::HudWindow,
            None,
            None,
        );
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = window;
    }
}

fn setup_tray(app: &AppHandle, state: &AppState) -> tauri::Result<()> {
    let locale = state.current_locale();
    let toggle_item = MenuItem::with_id(
        app,
        MENU_TOGGLE_ID,
        tray_toggle_label(locale),
        true,
        None::<&str>,
    )?;
    let quit_item = MenuItem::with_id(
        app,
        MENU_QUIT_ID,
        tray_quit_label(locale),
        true,
        None::<&str>,
    )?;
    state.set_tray_items(toggle_item.clone(), quit_item.clone());
    let menu = Menu::with_items(app, &[&toggle_item, &quit_item])?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("TokenBoxes")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app_handle, event| match event.id().as_ref() {
            MENU_TOGGLE_ID => toggle_window_visibility(app_handle),
            MENU_QUIT_ID => app_handle.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_window_visibility(tray.app_handle());
            }
        });

    if let Ok(icon) = Image::from_bytes(include_bytes!("../icons/icon.png")) {
        builder = builder.icon(icon);
    } else if let Some(default_icon) = app.default_window_icon().cloned() {
        builder = builder.icon(default_icon);
    }

    let _tray = builder.build(app)?;
    Ok(())
}

fn create_main_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let shown_once = Arc::new(AtomicBool::new(false));
    let shown_flag = Arc::clone(&shown_once);

    let window =
        WebviewWindowBuilder::new(app, MAIN_WINDOW_LABEL, WebviewUrl::App("index.html".into()))
            .title("TokenBoxes")
            .inner_size(980.0, 720.0)
            .min_inner_size(760.0, 560.0)
            .decorations(false)
            .transparent(true)
            .resizable(true)
            .shadow(true)
            .visible(false)
            .center()
            .initialization_script(include_str!("bridge.js"))
            .on_page_load(move |win, payload| {
                if payload.event() == PageLoadEvent::Finished
                    && !shown_flag.swap(true, Ordering::SeqCst)
                {
                    let _ = win.unminimize();
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            })
            .build()?;

    apply_window_material(&window);

    // Safety fallback: if PageLoadEvent::Finished is delayed or fails (e.g. devUrl not ready),
    // ensure the window becomes visible on the main thread rather than staying hidden forever.
    let fallback_handle = app.clone();
    let fallback_flag = Arc::clone(&shown_once);
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(1800)).await;
        if !fallback_flag.swap(true, Ordering::SeqCst) {
            let main_handle = fallback_handle.clone();
            let _ = fallback_handle.run_on_main_thread(move || {
                show_and_focus_window(&main_handle);
            });
        }
    });

    let app_handle = app.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { .. } = event {
            // Close button / Alt+F4 exits the entire application (including tray icon).
            app_handle.exit(0);
        }
    });

    Ok(window)
}

#[tauri::command]
fn widget_minimize(window: WebviewWindow) {
    // Confirmed UX: minimize button hides the widget into the system tray.
    let _ = window.hide();
}

#[tauri::command]
fn widget_close(app: AppHandle) {
    // Confirmed UX: close button exits the process completely.
    app.exit(0);
}

#[tauri::command]
fn widget_set_theme(window: WebviewWindow, theme: String) {
    let resolved = match theme.as_str() {
        "dark" => Some(Theme::Dark),
        "light" => Some(Theme::Light),
        _ => None,
    };
    if let Some(t) = resolved {
        let _ = window.set_theme(Some(t));
    }
}

#[tauri::command]
fn widget_start_dragging(window: WebviewWindow) {
    let _ = window.start_dragging();
}

#[tauri::command]
fn widget_get_locale(state: State<'_, AppState>) -> String {
    state.current_locale().as_lang_tag().to_string()
}

#[tauri::command]
async fn widget_set_locale(state: State<'_, AppState>, locale: String) -> Result<String, String> {
    let resolved = Locale::resolve_setting(&locale, state.current_locale());
    state.set_locale(resolved);

    // Serialize tray updates so rapid switches cannot overwrite the latest locale or tear items.
    // Release the StdMutex before spawning onto the blocking pool, where MenuItem::set_text
    // dispatches to the main thread without blocking Tokio async workers.
    let _update_guard = state.tray_update_lock.lock().await;
    let latest = state.current_locale();
    if let Some((toggle_item, quit_item)) = state.tray_items() {
        let _ = tokio::task::spawn_blocking(move || {
            let _ = toggle_item.set_text(tray_toggle_label(latest));
            let _ = quit_item.set_text(tray_quit_label(latest));
        })
        .await;
    }

    Ok(resolved.as_lang_tag().to_string())
}

#[tauri::command]
async fn widget_week(
    state: State<'_, AppState>,
    locale: Option<String>,
) -> Result<UsageReport, String> {
    let effective_locale = Locale::from_raw_or(locale.as_deref(), state.current_locale());
    state
        .usage_coordinator
        .run_with(move || run_scan_locale(effective_locale))
        .await
        .map(|mut report| {
            localize_usage_report(&mut report, effective_locale);
            report
        })
        .map_err(|err| localize_known_message(&err, effective_locale))
}

#[tauri::command]
async fn widget_quota(
    state: State<'_, AppState>,
    options: Option<QuotaQueryOptions>,
) -> Result<QuotaResponse, String> {
    let opts = options.unwrap_or_default();
    let mut config = QuotaFetchConfig::from_process();
    config.locale = state.current_locale();
    Ok(state.quota_coordinator.fetch(&opts, &config).await)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_and_focus_window(app);
        }))
        .manage(AppState::default())
        .setup(|app| {
            let handle = app.handle();
            let state = app.state::<AppState>();
            setup_tray(handle, &state)?;
            create_main_window(handle)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            widget_minimize,
            widget_close,
            widget_set_theme,
            widget_start_dragging,
            widget_get_locale,
            widget_set_locale,
            widget_week,
            widget_quota,
        ])
        .run(tauri::generate_context!())
        .expect("error while running TokenBoxes");
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;
    use std::sync::atomic::AtomicUsize;
    use std::time::Duration;

    use super::*;

    fn dummy_report(tag: &str) -> UsageReport {
        UsageReport {
            range_start: tag.to_string(),
            range_end: tag.to_string(),
            products: Vec::new(),
            pricing: BTreeMap::new(),
        }
    }

    #[tokio::test]
    async fn usage_scan_coordinator_deduplicates_concurrent_scans() {
        let coord = Arc::new(UsageScanCoordinator::new());
        let calls = Arc::new(AtomicUsize::new(0));

        let c1 = Arc::clone(&calls);
        let c2 = Arc::clone(&calls);
        let (r1, r2) = tokio::join!(
            coord.run_with(move || {
                c1.fetch_add(1, Ordering::SeqCst);
                std::thread::sleep(Duration::from_millis(60));
                dummy_report("2026-12-26")
            }),
            coord.run_with(move || {
                c2.fetch_add(1, Ordering::SeqCst);
                std::thread::sleep(Duration::from_millis(60));
                dummy_report("2026-12-26")
            }),
        );

        assert_eq!(r1.expect("r1").range_end, "2026-12-26");
        assert_eq!(r2.expect("r2").range_end, "2026-12-26");
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn usage_scan_coordinator_unblocks_waiter_if_owner_cancelled() {
        let coord = Arc::new(UsageScanCoordinator::new());

        let coord1 = Arc::clone(&coord);
        let owner = tokio::spawn(async move {
            coord1
                .run_with(|| {
                    std::thread::sleep(Duration::from_millis(400));
                    dummy_report("owner")
                })
                .await
        });

        tokio::time::sleep(Duration::from_millis(25)).await;

        let coord2 = Arc::clone(&coord);
        let waiter =
            tokio::spawn(async move { coord2.run_with(|| dummy_report("recovered")).await });

        tokio::time::sleep(Duration::from_millis(25)).await;
        owner.abort();

        let res = tokio::time::timeout(Duration::from_secs(2), waiter)
            .await
            .expect("waiter must not hang")
            .expect("join ok")
            .expect("scan ok");
        assert_eq!(res.range_end, "recovered");
    }

    #[test]
    fn app_state_locale_switching_handles_explicit_and_system_values() {
        let state = AppState::new(Locale::Zh);
        assert_eq!(state.current_locale(), Locale::Zh);

        let en = Locale::resolve_setting("en-US", state.current_locale());
        state.set_locale(en);
        assert_eq!(state.current_locale(), Locale::En);

        let zh = Locale::resolve_setting("zh-CN", state.current_locale());
        state.set_locale(zh);
        assert_eq!(state.current_locale(), Locale::Zh);

        let sys = Locale::resolve_setting("system", state.current_locale());
        state.set_locale(sys);
        assert_eq!(state.current_locale(), detect_system_locale());
    }
}
