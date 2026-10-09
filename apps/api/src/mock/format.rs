//! Text formatting shared by the mock providers' answers.

/// A signed percentage with two decimals, from a fraction.
pub(crate) fn percent(value: f64) -> String {
    format!("{:+.2}%", value * 100.0)
}

/// A price with thousands separators and the instrument's decimals.
pub(crate) fn price(value: f64, decimals: u8) -> String {
    let text = format!("{:.*}", usize::from(decimals), value.abs());
    let (whole, fraction) = text
        .split_once('.')
        .map_or((text.as_str(), None), |(w, f)| (w, Some(f)));
    let mut grouped = String::new();
    for (index, digit) in whole.chars().enumerate() {
        if index > 0 && (whole.len() - index) % 3 == 0 {
            grouped.push(',');
        }
        grouped.push(digit);
    }
    let sign = if value < 0.0 { "-" } else { "" };
    match fraction {
        Some(fraction) => format!("{sign}{grouped}.{fraction}"),
        None => format!("{sign}{grouped}"),
    }
}

/// Dollars with cents, signed on request.
pub(crate) fn money(value: f64, signed: bool) -> String {
    let sign = match (signed, value < 0.0) {
        (_, true) => "-",
        (true, false) => "+",
        (false, false) => "",
    };
    format!("{sign}${}", price(value.abs(), 2))
}

pub(crate) fn capitalized(word: &str) -> String {
    let mut chars = word.chars();
    chars.next().map_or_else(String::new, |first| {
        first.to_uppercase().chain(chars).collect()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prices_are_grouped_with_fixed_decimals() {
        assert_eq!(price(97_512.26, 1), "97,512.3");
        assert_eq!(price(1_234_567.0, 2), "1,234,567.00");
        assert_eq!(price(182.4567, 3), "182.457");
        assert_eq!(price(-41.2, 0), "-41");
    }

    #[test]
    fn money_is_signed_on_request() {
        assert_eq!(money(1_234.5, false), "$1,234.50");
        assert_eq!(money(12.0, true), "+$12.00");
        assert_eq!(money(-12.0, false), "-$12.00");
        assert_eq!(capitalized("long"), "Long");
    }
}
