//! Rebuilds the SVG on stdin as `GET /v1/market/logos` would serve it, for
//! `scripts/market-logos.mjs`. Fails when it would be refused.

use std::io::{Read, Write};

use dexera_api::market::logo::LogoImage;

fn main() {
    let mut svg = Vec::new();
    std::io::stdin().read_to_end(&mut svg).expect("read stdin");
    let Some(logo) = LogoImage::parse(&svg) else {
        eprintln!("The SVG is not one Dexera serves.");
        std::process::exit(1);
    };
    std::io::stdout()
        .write_all(logo.as_str().as_bytes())
        .expect("write stdout");
}
