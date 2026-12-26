use std::collections::BTreeMap;
use std::sync::OnceLock;

use crate::core::types::ModelPrice;

const MODEL_PRICES_JSON: &str = include_str!("../../../scripts/model-prices.json");

static PRICING_CACHE: OnceLock<BTreeMap<String, ModelPrice>> = OnceLock::new();

/// Return the bundled per-million USD model price table compiled from `scripts/model-prices.json`.
pub fn load_model_pricing() -> BTreeMap<String, ModelPrice> {
    PRICING_CACHE
        .get_or_init(|| {
            serde_json::from_str::<BTreeMap<String, ModelPrice>>(MODEL_PRICES_JSON)
                .unwrap_or_default()
        })
        .clone()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn load_model_pricing_reads_bundled_price_table() {
        let pricing = load_model_pricing();
        assert_eq!(pricing.len(), 250);
        assert_eq!(
            pricing.get("longcat-2.5"),
            Some(&ModelPrice {
                input_per_million: 0.3,
                output_per_million: 1.2,
                cache_read_per_million: 0.006,
                cache_write_per_million: 0.0,
            })
        );
        assert_eq!(
            pricing.get("deepseek-flash"),
            Some(&ModelPrice {
                input_per_million: 0.3,
                output_per_million: 1.2,
                cache_read_per_million: 0.006,
                cache_write_per_million: 0.0,
            })
        );
        assert_eq!(
            pricing.get("gemini-helium"),
            Some(&ModelPrice {
                input_per_million: 1.5,
                output_per_million: 7.5,
                cache_read_per_million: 0.075,
                cache_write_per_million: 0.0,
            })
        );
        assert!(!pricing.contains_key("gemini-4-helium"));
    }
}
