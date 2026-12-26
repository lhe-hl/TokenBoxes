use chrono::{DateTime, Local, NaiveDate, NaiveDateTime, TimeZone, Timelike, Utc};

/// Format a Unix epoch timestamp in milliseconds into local `YYYY-MM-DD`.
pub fn local_day(timestamp_ms: i64) -> Option<String> {
    let dt = DateTime::<Utc>::from_timestamp_millis(timestamp_ms)?.with_timezone(&Local);
    Some(dt.format("%Y-%m-%d").to_string())
}

/// Extract the local hour (`0..=23`) from a Unix epoch timestamp in milliseconds.
pub fn local_hour(timestamp_ms: i64) -> Option<u8> {
    let dt = DateTime::<Utc>::from_timestamp_millis(timestamp_ms)?.with_timezone(&Local);
    Some(dt.hour() as u8)
}

/// Compute today's local `YYYY-MM-DD` label and exclusive end-of-day Unix timestamp in milliseconds,
/// matching JS `new Date(\`${rangeEnd}T00:00:00\`).getTime() + 86_400_000`.
pub fn today_range_end() -> (String, i64) {
    let now = Local::now();
    let date = now.date_naive();
    let range_end = date.format("%Y-%m-%d").to_string();
    let range_end_ms = local_day_end_ms(&range_end).unwrap_or_else(|| now.timestamp_millis());
    (range_end, range_end_ms)
}

/// Given a `YYYY-MM-DD` string, return `local_midnight(day) + 86_400_000`.
pub fn local_day_end_ms(day: &str) -> Option<i64> {
    let date = NaiveDate::parse_from_str(day, "%Y-%m-%d").ok()?;
    let midnight = date.and_hms_opt(0, 0, 0)?;
    let local_dt = Local
        .from_local_datetime(&midnight)
        .earliest()
        .or_else(|| Local.from_local_datetime(&midnight).latest())?;
    Some(local_dt.timestamp_millis() + 86_400_000)
}

/// Format current UTC timestamp as ISO-8601 (`YYYY-MM-DDTHH:MM:SS.sssZ`), matching JS `Date.toISOString()`.
pub fn now_iso_utc() -> String {
    Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

/// Format a Unix epoch timestamp in milliseconds as UTC ISO-8601 (`YYYY-MM-DDTHH:MM:SS.sssZ`).
pub fn epoch_ms_to_iso_utc(ms: i64) -> Option<String> {
    let dt = DateTime::<Utc>::from_timestamp_millis(ms)?;
    Some(dt.to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
}

/// Format a positive finite Unix epoch timestamp in seconds as UTC ISO-8601.
pub fn epoch_secs_to_iso_utc(seconds: f64) -> Option<String> {
    if !seconds.is_finite() || seconds <= 0.0 {
        return None;
    }
    let ms = (seconds * 1000.0).trunc();
    if !ms.is_finite() || ms < (i64::MIN as f64) || ms > (i64::MAX as f64) {
        return None;
    }
    epoch_ms_to_iso_utc(ms as i64)
}

/// Parse an ISO-8601 / RFC 3339 timestamp string into epoch milliseconds, matching JS `Date.parse`.
pub fn parse_timestamp_str(raw: &str) -> Option<i64> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    if let Ok(dt) = DateTime::parse_from_rfc3339(trimmed) {
        return Some(dt.timestamp_millis());
    }

    // Normalize a single date/time space separator to 'T' for RFC 3339 / ISO-8601 parsing.
    let normalized = if trimmed.contains(' ') {
        Some(trimmed.replacen(' ', "T", 1))
    } else {
        None
    };
    let candidate = normalized.as_deref().unwrap_or(trimmed);

    if normalized.is_some() {
        if let Ok(dt) = DateTime::parse_from_rfc3339(candidate) {
            return Some(dt.timestamp_millis());
        }
    }

    // Handle ISO-8601 with explicit timezone offsets that RFC 3339 rejects:
    // - Colon-less offsets (`+0800`, `-0500`)
    // - Minute-precision timestamps (`YYYY-MM-DDTHH:MMZ`, `YYYY-MM-DDTHH:MM+08:00`, `+0800`)
    for fmt in [
        "%Y-%m-%dT%H:%M:%S%.f%z",
        "%Y-%m-%dT%H:%M:%S%z",
        "%Y-%m-%dT%H:%M%#z",
        "%Y-%m-%dT%H:%M%z",
        "%Y-%m-%dT%H:%M%:z",
    ] {
        if let Ok(dt) = DateTime::parse_from_str(candidate, fmt) {
            return Some(dt.timestamp_millis());
        }
    }
    if let Some(without_z) = candidate
        .strip_suffix('Z')
        .or_else(|| candidate.strip_suffix('z'))
    {
        if let Ok(naive) = NaiveDateTime::parse_from_str(without_z, "%Y-%m-%dT%H:%M") {
            return Some(Utc.from_utc_datetime(&naive).timestamp_millis());
        }
    }

    // Handle ISO date-only ("YYYY-MM-DD"): JS Date.parse treats date-only ISO strings as UTC midnight.
    if trimmed.len() == 10 {
        if let Ok(date) = NaiveDate::parse_from_str(trimmed, "%Y-%m-%d") {
            let dt = date.and_hms_opt(0, 0, 0)?;
            return Some(Utc.from_utc_datetime(&dt).timestamp_millis());
        }
    }

    // Handle naive ISO date-time without timezone ("YYYY-MM-DDTHH:MM[:SS[.fff]]"): JS treats as local time.
    for fmt in [
        "%Y-%m-%dT%H:%M:%S%.f",
        "%Y-%m-%dT%H:%M:%S",
        "%Y-%m-%dT%H:%M",
    ] {
        if let Ok(naive) = NaiveDateTime::parse_from_str(candidate, fmt) {
            if let Some(local_dt) = Local
                .from_local_datetime(&naive)
                .earliest()
                .or_else(|| Local.from_local_datetime(&naive).latest())
            {
                return Some(local_dt.timestamp_millis());
            }
        }
    }

    None
}

/// Parse a JSON timestamp value that may be a numeric epoch ms or a numeric string.
pub fn parse_epoch_ms_value(value: Option<&serde_json::Value>) -> Option<i64> {
    let v = value?;
    if let Some(i) = v.as_i64() {
        return Some(i);
    }
    if let Some(u) = v.as_u64() {
        return i64::try_from(u).ok();
    }
    if let Some(f) = v.as_f64() {
        if f.is_finite() {
            return Some(f as i64);
        }
        return None;
    }
    if let Some(s) = v.as_str() {
        let trimmed = s.trim();
        if let Ok(i) = trimmed.parse::<i64>() {
            return Some(i);
        }
        if let Ok(f) = trimmed.parse::<f64>() {
            if f.is_finite() {
                return Some(f as i64);
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_rfc3339_and_local_helpers() {
        let ms = parse_timestamp_str("2026-06-01T12:34:56.789Z").expect("valid rfc3339");
        assert!(local_day(ms).is_some());
        assert!(local_hour(ms).is_some_and(|h| h <= 23));
        assert!(parse_timestamp_str("").is_none());
        assert!(parse_timestamp_str("not-a-date").is_none());
    }

    #[test]
    fn parse_date_only_as_utc_midnight() {
        let ms = parse_timestamp_str("2026-05-13").expect("date only");
        let utc_midnight = Utc
            .with_ymd_and_hms(2026, 5, 13, 0, 0, 0)
            .single()
            .expect("valid utc");
        assert_eq!(ms, utc_midnight.timestamp_millis());
    }

    #[test]
    fn parse_iso8601_colonless_offsets_and_minute_precision() {
        let expected_utc = Utc
            .with_ymd_and_hms(2026, 6, 1, 4, 0, 0)
            .single()
            .expect("utc")
            .timestamp_millis();
        assert_eq!(
            parse_timestamp_str("2026-06-01T12:00:00+0800"),
            Some(expected_utc)
        );
        assert_eq!(
            parse_timestamp_str("2026-06-01 12:00:00.000+0800"),
            Some(expected_utc)
        );
        assert_eq!(
            parse_timestamp_str("2026-06-01T12:00+0800"),
            Some(expected_utc)
        );
        assert_eq!(
            parse_timestamp_str("2026-06-01T12:00+08:00"),
            Some(expected_utc)
        );
        assert_eq!(parse_timestamp_str("2026-06-01T04:00Z"), Some(expected_utc));
        assert!(parse_timestamp_str("2026-06-01T12:00").is_some());
        assert!(parse_timestamp_str("2026-06-01 12:00").is_some());
    }
}
