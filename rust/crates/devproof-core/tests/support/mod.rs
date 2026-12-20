//! Shared helpers for the differential test targets.

use serde_json::Value;

fn short(value: &Value) -> String {
    let text = value.to_string();
    let mut output: String = text.chars().take(240).collect();
    if output.len() < text.len() {
        output.push('…');
    }
    output
}

fn first_difference(expected: &Value, actual: &Value, path: &str) -> Option<String> {
    match (expected, actual) {
        (Value::Object(expected_map), Value::Object(actual_map)) => {
            let mut keys: Vec<&String> = expected_map.keys().chain(actual_map.keys()).collect();
            keys.sort_unstable();
            keys.dedup();
            for key in keys {
                match (expected_map.get(key), actual_map.get(key)) {
                    (Some(expected_value), Some(actual_value)) => {
                        if let Some(difference) =
                            first_difference(expected_value, actual_value, &format!("{path}.{key}"))
                        {
                            return Some(difference);
                        }
                    }
                    (Some(expected_value), None) => {
                        return Some(format!(
                            "{path}.{key}: missing in Rust; TypeScript has {}",
                            short(expected_value)
                        ));
                    }
                    (None, Some(actual_value)) => {
                        return Some(format!(
                            "{path}.{key}: unexpected in Rust: {}",
                            short(actual_value)
                        ));
                    }
                    (None, None) => {}
                }
            }
            None
        }
        (Value::Array(expected_items), Value::Array(actual_items)) => {
            if expected_items.len() != actual_items.len() {
                return Some(format!(
                    "{path}: array length TypeScript {} vs Rust {}",
                    expected_items.len(),
                    actual_items.len()
                ));
            }
            for (index, (expected_item, actual_item)) in
                expected_items.iter().zip(actual_items).enumerate()
            {
                if let Some(difference) =
                    first_difference(expected_item, actual_item, &format!("{path}[{index}]"))
                {
                    return Some(difference);
                }
            }
            None
        }
        (Value::Number(expected_number), Value::Number(actual_number)) => {
            let expected_float = expected_number.as_f64().expect("finite number");
            let actual_float = actual_number.as_f64().expect("finite number");
            if expected_float != actual_float {
                Some(format!(
                    "{path}: number TypeScript {expected_float} vs Rust {actual_float}"
                ))
            } else {
                None
            }
        }
        (expected_value, actual_value) => {
            if expected_value != actual_value {
                Some(format!(
                    "{path}: TypeScript {} vs Rust {}",
                    short(expected_value),
                    short(actual_value)
                ))
            } else {
                None
            }
        }
    }
}

/// Assert two JSON values are equal (numbers compared as `f64`), reporting the
/// first differing path.
pub fn assert_json_eq(expected: &Value, actual: &Value, context: &str) {
    if let Some(difference) = first_difference(expected, actual, "result") {
        panic!("{context} differs from TypeScript:\n{difference}");
    }
}
