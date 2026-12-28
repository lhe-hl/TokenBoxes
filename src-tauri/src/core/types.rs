use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// Token usage counters for a model, day, or single local hour bucket.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenCounts {
    #[serde(default)]
    pub fresh_input: u64,
    #[serde(default)]
    pub cache_read: u64,
    #[serde(default)]
    pub cache_write: u64,
    #[serde(default)]
    pub output: u64,
    #[serde(default)]
    pub requests: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hours: Option<BTreeMap<String, TokenCounts>>,
}

impl TokenCounts {
    pub fn empty() -> Self {
        Self::default()
    }

    pub fn new(
        fresh_input: u64,
        cache_read: u64,
        cache_write: u64,
        output: u64,
        requests: u64,
    ) -> Self {
        Self {
            fresh_input,
            cache_read,
            cache_write,
            output,
            requests,
            hours: None,
        }
    }

    pub fn total_tokens(&self) -> u64 {
        self.fresh_input
            .saturating_add(self.cache_read)
            .saturating_add(self.cache_write)
            .saturating_add(self.output)
    }
}

/// Nested map: `YYYY-MM-DD` -> (`model_id` -> `TokenCounts`).
pub type DayModels = BTreeMap<String, BTreeMap<String, TokenCounts>>;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelUsage {
    pub id: String,
    pub counts: TokenCounts,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProductStatus {
    Ready,
    Missing,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductReport {
    pub id: String,
    pub name: String,
    pub status: ProductStatus,
    pub source_present: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error_message: Option<String>,
    pub days: BTreeMap<String, Vec<ModelUsage>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelPrice {
    pub input_per_million: f64,
    pub output_per_million: f64,
    pub cache_read_per_million: f64,
    pub cache_write_per_million: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageReport {
    pub range_start: String,
    pub range_end: String,
    pub products: Vec<ProductReport>,
    pub pricing: BTreeMap<String, ModelPrice>,
}
