use std::collections::BTreeMap;
use std::fs;
use std::path::{Component, Path, PathBuf};

use crate::core::ledger::{stat_signature, wal_path_for, FileMeta};

#[derive(Debug, Clone)]
pub struct CollectedFiles {
    pub any_root_exists: bool,
    pub files: BTreeMap<String, FileMeta>,
}

/// Recursively walk `roots` and collect metadata for files accepted by `accept`.
/// Relative keys use forward slashes (`"{root_index}:{rel}"`) so ledger entries stay portable
/// between Windows and POSIX. When `include_wal` is true, merges `<file>-wal` mtime/size.
pub fn collect_files<F>(roots: &[PathBuf], accept: F, include_wal: bool) -> CollectedFiles
where
    F: Fn(&Path) -> bool,
{
    let mut files = BTreeMap::new();
    let mut any_root_exists = false;

    for (root_index, root) in roots.iter().enumerate() {
        if !root.exists() {
            continue;
        }
        any_root_exists = true;
        let mut stack = vec![root.clone()];

        while let Some(current) = stack.pop() {
            let Ok(entries) = fs::read_dir(&current) else {
                continue;
            };
            for entry_res in entries {
                let Ok(entry) = entry_res else {
                    continue;
                };
                let full = entry.path();
                let Ok(file_type) = entry.file_type() else {
                    continue;
                };
                if file_type.is_dir() {
                    stack.push(full);
                    continue;
                }
                if !accept(&full) {
                    continue;
                }
                let Some((mut mtime_ms, mut size)) = stat_signature(&full) else {
                    continue;
                };
                if include_wal {
                    if let Some((wal_mtime_ms, wal_size)) = stat_signature(&wal_path_for(&full)) {
                        mtime_ms = mtime_ms.max(wal_mtime_ms);
                        size = size.saturating_add(wal_size);
                    }
                }
                let rel = normalize_relative_path(root, &full);
                files.insert(
                    format!("{root_index}:{rel}"),
                    FileMeta {
                        full_path: full,
                        mtime_ms,
                        size,
                    },
                );
            }
        }
    }

    CollectedFiles {
        any_root_exists,
        files,
    }
}

pub fn normalize_relative_path(root: &Path, full: &Path) -> String {
    let rel = full.strip_prefix(root).unwrap_or(full);
    let mut parts = Vec::new();
    for comp in rel.components() {
        if let Component::Normal(seg) = comp {
            parts.push(seg.to_string_lossy().into_owned());
        }
    }
    parts.join("/")
}

pub fn has_file_suffix(path: &Path, suffix: &str) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.ends_with(suffix))
}
