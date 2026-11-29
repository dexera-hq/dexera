//! Market logos: a small SVG for a market whose logo the web application does not carry itself.
//!
//! The bytes come from a provider and are untrusted. `LogoImage` rebuilds the drawing from an
//! allowlist of SVG elements and attributes instead of passing the file on: scripts, embedded
//! documents, event handlers, comments and editor data are left out, and anything that could
//! load something else, animate or grow without bound refuses the whole logo. What is left is
//! served with `nosniff` and a sandboxing policy, and the interface shows it only in an `<img>`.
//! The same rebuild checks the logos the web application carries (`scripts/market-logos.mjs`).

use axum::{
    extract::{Path, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use quick_xml::{
    XmlVersion,
    events::{BytesStart, Event},
    reader::Reader,
};

use super::InstrumentId;
use crate::{
    AppState, auth,
    error::{ApiError, ErrorResponse},
};

/// Larger logos are refused: reading one takes CPU time, which the Workers free plan limits.
pub const MAX_LOGO_BYTES: usize = 300 * 1024;
/// How deep elements may nest.
const MAX_DEPTH: usize = 32;
/// Each `<use>` can repeat what it points at, so nested ones multiply.
const MAX_USES: usize = 8;
/// The largest side of a picture inside a logo, so a small file cannot decode to a huge one.
const MAX_PICTURE_SIDE: u32 = 1024;

pub const LOGO_CONTENT_TYPE: &str = "image/svg+xml";
/// A signed-in browser asks again once a day, whether or not there is a logo.
pub const LOGO_CACHE_CONTROL: &str = "private, max-age=86400";
/// Nothing in a logo may run or load, even if one were opened as a page. Its own styles apply.
pub const LOGO_CONTENT_SECURITY_POLICY: &str =
    "default-src 'none'; style-src 'unsafe-inline'; sandbox";

/// Drawn, or grouping what is drawn.
const ELEMENTS: [&str; 34] = [
    "svg",
    "g",
    "path",
    "circle",
    "ellipse",
    "rect",
    "line",
    "polygon",
    "polyline",
    "defs",
    "use",
    "image",
    "symbol",
    "style",
    "clipPath",
    "mask",
    "pattern",
    "linearGradient",
    "radialGradient",
    "stop",
    "filter",
    "feBlend",
    "feColorMatrix",
    "feComponentTransfer",
    "feComposite",
    "feDropShadow",
    "feFlood",
    "feFuncA",
    "feFuncB",
    "feFuncG",
    "feFuncR",
    "feGaussianBlur",
    "feMerge",
    "feMergeNode",
];
/// Drawn, but only within a filter.
const FILTER_OFFSET: &str = "feOffset";

/// Left out with everything inside: they draw nothing in an `<img>`. Any other element that is
/// not in `ELEMENTS` may be part of the drawing, so it refuses the logo.
const DROPPED: [&str; 5] = ["title", "desc", "metadata", "script", "foreignObject"];

/// Kept; any other attribute is left out. Values that name something are checked besides.
const ATTRIBUTES: [&str; 92] = [
    "amplitude",
    "class",
    "clip-path",
    "clip-rule",
    "clipPathUnits",
    "color-interpolation-filters",
    "cx",
    "cy",
    "d",
    "display",
    "dx",
    "dy",
    "enable-background",
    "exponent",
    "fill",
    "fill-opacity",
    "fill-rule",
    "filter",
    "filterUnits",
    "flood-color",
    "flood-opacity",
    "fr",
    "fx",
    "fy",
    "gradientTransform",
    "gradientUnits",
    "height",
    "href",
    "id",
    "image-rendering",
    "in",
    "in2",
    "intercept",
    "k1",
    "k2",
    "k3",
    "k4",
    "mask",
    "mask-type",
    "maskContentUnits",
    "maskUnits",
    "mix-blend-mode",
    "mode",
    "offset",
    "opacity",
    "operator",
    "overflow",
    "paint-order",
    "patternContentUnits",
    "patternTransform",
    "patternUnits",
    "points",
    "preserveAspectRatio",
    "primitiveUnits",
    "r",
    "result",
    "rx",
    "ry",
    "shape-rendering",
    "slope",
    "spreadMethod",
    "stdDeviation",
    "stop-color",
    "stop-opacity",
    "stroke",
    "stroke-dasharray",
    "stroke-dashoffset",
    "stroke-linecap",
    "stroke-linejoin",
    "stroke-miterlimit",
    "stroke-opacity",
    "stroke-width",
    "style",
    "tableValues",
    "text-rendering",
    "transform",
    "transform-origin",
    "type",
    "values",
    "vector-effect",
    "version",
    "viewBox",
    "visibility",
    "width",
    "x",
    "x1",
    "x2",
    "xChannelSelector",
    "xlink:href",
    "y",
    "y1",
    "y2",
];

/// A rebuilt SVG, safe to show as an image.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LogoImage(String);

impl LogoImage {
    /// Rebuilds `svg`, or None when it is too large, malformed or not wholly understood.
    pub fn parse(svg: &[u8]) -> Option<Self> {
        if svg.len() > MAX_LOGO_BYTES {
            return None;
        }
        rebuild(std::str::from_utf8(svg).ok()?).map(Self)
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

fn rebuild(svg: &str) -> Option<String> {
    let mut reader = Reader::from_str(svg.trim_start_matches('\u{feff}'));
    let mut out = String::with_capacity(svg.len());
    // The open elements' names; the last is the one being read.
    let mut open: Vec<String> = Vec::new();
    let mut finished = false;
    let mut uses = 0;
    loop {
        match reader.read_event().ok()? {
            Event::Start(tag) => match element(&tag, &open, finished)? {
                Some(name) => {
                    uses += usize::from(name == "use");
                    write_tag(&mut out, &tag, &name, open.is_empty())?;
                    out.push('>');
                    open.push(name);
                }
                None => {
                    reader.read_to_end(tag.name()).ok()?;
                }
            },
            Event::Empty(tag) => {
                if let Some(name) = element(&tag, &open, finished)? {
                    // An empty drawing.
                    if open.is_empty() {
                        return None;
                    }
                    uses += usize::from(name == "use");
                    write_tag(&mut out, &tag, &name, false)?;
                    out.push_str("/>");
                }
            }
            Event::End(_) => {
                let name = open.pop()?;
                out.push_str("</");
                out.push_str(&name);
                out.push('>');
                finished = open.is_empty();
            }
            // Text draws nothing here (there is no `<text>`), except a stylesheet's.
            Event::Text(text) => style(&mut out, &open, &text)?,
            Event::CData(text) => style(&mut out, &open, &text)?,
            // Only a stylesheet or text could hold one, and a stylesheet has no use for it.
            Event::GeneralRef(_) => {
                if open.last().is_some_and(|name| name == "style") {
                    return None;
                }
            }
            // Doctypes are dropped, entities and all: a reference to one is refused where used.
            Event::Comment(_) | Event::Decl(_) | Event::PI(_) | Event::DocType(_) => {}
            Event::Eof => break,
        }
        if open.len() > MAX_DEPTH || uses > MAX_USES {
            return None;
        }
    }
    finished.then_some(out)
}

/// The element's name if it is kept, `Some(None)` if it is left out, or None to refuse the logo.
fn element(tag: &BytesStart, open: &[String], finished: bool) -> Option<Option<String>> {
    let name = tag.name().into_inner().to_owned();
    let root = open.is_empty();
    // One root, and it is the drawing.
    if finished || root != (name == "svg") {
        return None;
    }
    // A stylesheet holds only text.
    if open.last().is_some_and(|parent| parent == "style") {
        return None;
    }
    // Another vocabulary, such as an editor's own data.
    if name.contains(':') || DROPPED.contains(&name.as_str()) {
        return Some(None);
    }
    let kept = ELEMENTS.contains(&name.as_str()) || name == FILTER_OFFSET;
    kept.then_some(Some(name))
}

fn write_tag(out: &mut String, tag: &BytesStart, name: &str, root: bool) -> Option<()> {
    out.push('<');
    out.push_str(name);
    if root {
        out.push_str(r#" xmlns="http://www.w3.org/2000/svg""#);
        out.push_str(r#" xmlns:xlink="http://www.w3.org/1999/xlink""#);
    }
    for attribute in tag.attributes() {
        let attribute = attribute.ok()?;
        let key = attribute.key.into_inner();
        if !ATTRIBUTES.contains(&key) {
            continue;
        }
        // Custom entities do not resolve, so they refuse the logo.
        let value = attribute.normalized_value(XmlVersion::Implicit1_0).ok()?;
        let safe = match key {
            "href" | "xlink:href" if name == "image" => is_picture(&value),
            "href" | "xlink:href" => value.starts_with('#'),
            _ => !loads(&value),
        };
        if !safe {
            return None;
        }
        out.push(' ');
        out.push_str(key);
        out.push_str("=\"");
        out.push_str(&quick_xml::escape::escape(value.as_ref()));
        out.push('"');
    }
    Some(())
}

/// Whether a reference is a PNG of reasonable size inside the file itself.
fn is_picture(reference: &str) -> bool {
    let Some(data) = reference.strip_prefix("data:image/png;base64,") else {
        return false;
    };
    let data: String = data.split_ascii_whitespace().collect();
    let Ok(bytes) = STANDARD.decode(data) else {
        return false;
    };
    // The signature, then the header chunk, which starts with the width and height.
    let Some((header, _)) = bytes.split_first_chunk::<24>() else {
        return false;
    };
    let side = |at: usize| {
        header[at..]
            .iter()
            .take(4)
            .fold(0, |n, byte| n << 8 | u32::from(*byte))
    };
    header.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR")
        && (1..=MAX_PICTURE_SIDE).contains(&side(16))
        && (1..=MAX_PICTURE_SIDE).contains(&side(20))
}

/// Appends a stylesheet's text, refusing one that loads something or animates.
fn style(out: &mut String, open: &[String], text: &str) -> Option<()> {
    if open.last().is_none_or(|name| name != "style") {
        return Some(());
    }
    if text.contains(['<', '&', '@']) || text.contains("animation") || loads(text) {
        return None;
    }
    out.push_str(text);
    Some(())
}

/// Whether a value or stylesheet names anything outside the drawing. `url(#id)` is inside it. CSS
/// escapes and comments can hide a name, so they count too.
fn loads(value: &str) -> bool {
    let value = value.to_ascii_lowercase();
    let outside = value.split("url(").skip(1).any(|target| {
        let target = target.trim_start().trim_start_matches(['"', '\'']);
        !target.starts_with('#')
    });
    outside
        || value.contains('\\')
        || [
            "/*",
            "://",
            "javascript:",
            "data:",
            "image(",
            "image-set(",
            "src(",
            "var(",
            "expression(",
        ]
        .iter()
        .any(|hidden| value.contains(hidden))
}

/// A market's logo, when the provider has one Dexera can attribute to that market. The web
/// application carries most logos itself and asks only for the others. Requires a session.
#[utoipa::path(
    get,
    path = "/v1/market/logos/{instrument}",
    tag = "market",
    security(("session" = [])),
    params(("instrument" = InstrumentId, Path, description = "The market, listed or delisted")),
    responses(
        (status = 200, description = "The logo, rebuilt from an allowlist of SVG", body = String, content_type = "image/svg+xml"),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "Unknown market, or it has no logo", body = ErrorResponse),
        (status = 503, description = "Market data or its logos are unavailable", body = ErrorResponse)
    )
)]
pub async fn get_logo(
    Path(instrument): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    auth::authenticate(&state, &headers).await?;
    let market = state.market()?;
    let logo = match InstrumentId::parse(&instrument) {
        Some(id) => market.logo(&id).await?,
        None => None,
    };
    let mut response = match logo {
        Some(LogoImage(svg)) => (StatusCode::OK, svg).into_response(),
        None => ApiError::UnknownLogo.into_response(),
    };
    let found = response.status() == StatusCode::OK;
    let headers = response.headers_mut();
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static(LOGO_CACHE_CONTROL),
    );
    if found {
        headers.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static(LOGO_CONTENT_TYPE),
        );
        headers.insert(
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        );
        headers.insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static(LOGO_CONTENT_SECURITY_POLICY),
        );
    }
    Ok(response)
}

#[cfg(test)]
mod tests {
    use super::*;

    const XMLNS: &str =
        r#"xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink""#;

    fn rebuilt(body: &str) -> Option<String> {
        LogoImage::parse(format!("<svg>{body}</svg>").as_bytes()).map(|logo| {
            logo.0
                .strip_prefix(&format!("<svg {XMLNS}>"))
                .and_then(|rest| rest.strip_suffix("</svg>"))
                .unwrap()
                .to_owned()
        })
    }

    #[test]
    fn a_drawing_survives_whole() {
        for drawing in [
            r##"<g fill="#fff"><path d="M0 0h24v24H0z"/><circle cx="1" cy="2" r="3"/></g>"##,
            r##"<defs><linearGradient id="a"><stop offset="0" stop-color="red"/></linearGradient></defs><path fill="url(#a)" d="M0 0"/>"##,
            r##"<style>.a{fill:url(#b)}</style><path class="a" d="M0 0"/>"##,
            r##"<g id="a"><path d="M0 0"/></g><use xlink:href="#a"/>"##,
            r##"<path style="mix-blend-mode:multiply" d="M0 0"/>"##,
        ] {
            assert_eq!(rebuilt(drawing).as_deref(), Some(drawing));
        }
    }

    /// The start of a square PNG, as a reference.
    fn picture(side: u32) -> String {
        let side = side.to_be_bytes();
        let png = [
            b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".as_slice(),
            &side,
            &side,
            b"\x08\x06\0\0\0",
        ]
        .concat();
        format!("data:image/png;base64,{}", STANDARD.encode(png))
    }

    #[test]
    fn a_picture_inside_the_file_is_kept() {
        let svg = format!(r#"<image width="1" href="{}"/>"#, picture(MAX_PICTURE_SIDE));
        assert_eq!(rebuilt(&svg).as_deref(), Some(svg.as_str()));
        let wrapped = svg.replace("base64,", "base64,\n ");
        assert!(rebuilt(&wrapped).is_some());
    }

    #[test]
    fn what_can_run_or_says_nothing_is_left_out() {
        for hidden in [
            "<script>alert(1)</script>",
            r#"<script href="https://evil.test/x.js"/>"#,
            "<foreignObject><body><script>alert(1)</script></body></foreignObject>",
            "<title>Logo</title>",
            "<metadata><rdf:RDF/></metadata>",
            "<sodipodi:namedview/>",
            "<!-- note -->",
            "<?xml-stylesheet href=\"https://evil.test/x.css\"?>",
            "text",
        ] {
            let svg = format!(r#"{hidden}<path d="M0 0"/>"#);
            assert_eq!(
                rebuilt(&svg).as_deref(),
                Some(r#"<path d="M0 0"/>"#),
                "{hidden}"
            );
        }
        for attribute in [
            "onload",
            "onclick",
            "OnLoad",
            "xml:base",
            "data-x",
            "xlink:title",
        ] {
            let svg = format!(r#"<path {attribute}="alert(1)" d="M0 0"/>"#);
            assert_eq!(
                rebuilt(&svg).as_deref(),
                Some(r#"<path d="M0 0"/>"#),
                "{attribute}"
            );
        }
    }

    #[test]
    fn what_could_load_animate_or_expand_refuses_the_logo() {
        let uses = r##"<use href="#a"/>"##.repeat(MAX_USES + 1);
        let deep = "<g>".repeat(MAX_DEPTH) + &"</g>".repeat(MAX_DEPTH);
        for refused in [
            r#"<image href="https://evil.test/x.png"/>"#,
            r#"<image href="data:image/png;base64,AA=="/>"#,
            r#"<image href="data:image/svg+xml;base64,PHN2Zy8+"/>"#,
            r##"<image href="#a"/>"##,
            &format!(r#"<image href="{}"/>"#, picture(MAX_PICTURE_SIDE + 1)),
            &format!(r#"<use href="{}"/>"#, picture(1)),
            &format!(r#"<path fill="url({})" d="M0 0"/>"#, picture(1)),
            r#"<use href="https://evil.test/x.svg#a"/>"#,
            r#"<use xlink:href="data:image/svg+xml,x#a"/>"#,
            r#"<a href="javascript:alert(1)"><path d="M0 0"/></a>"#,
            r#"<path fill="url(https://evil.test/x)" d="M0 0"/>"#,
            r#"<path fill="URL( 'https://evil.test/x')" d="M0 0"/>"#,
            r#"<path fill="u&#114;l(//evil.test/x)" d="M0 0"/>"#,
            r#"<path style="fill:\75rl(//evil.test/x)" d="M0 0"/>"#,
            r#"<path style="fill:url/**/(//evil.test)" d="M0 0"/>"#,
            "<style>@import 'https://evil.test/x.css';</style>",
            "<style>.a{background:url(//evil.test/x)}</style>",
            "<style>.a{animation:b 1s}</style>",
            "<style>.a{fill:&#117;rl(//evil.test)}</style>",
            "<style><![CDATA[@import '//evil.test']]></style>",
            "<style><g/></style>",
            r#"<animate attributeName="href" to="javascript:alert(1)"/>"#,
            r#"<set attributeName="fill" to="red"/>"#,
            r#"<text>BTC</text>"#,
            "<iframe/>",
            "<svg></svg>",
            r#"<path d="&entity;"/>"#,
            r#"<path d="M0 0" d="M1 1"/>"#,
            "<g>",
            "</svg><svg>",
            &uses,
            &deep,
        ] {
            assert_eq!(rebuilt(refused), None, "{refused}");
        }
        for document in [
            "",
            "not markup",
            "<!doctype html><html></html>",
            "<svg/>",
            r#"<svg><path d="M0 0"/>"#,
            r#"<!DOCTYPE svg [<!ENTITY a "x">]><svg><path d="&a;"/></svg>"#,
        ] {
            assert_eq!(LogoImage::parse(document.as_bytes()), None, "{document}");
        }
        assert_eq!(LogoImage::parse(&[0xff, 0xfe]), None);
        let large = format!("<svg><path d=\"{}\"/></svg>", "0".repeat(MAX_LOGO_BYTES));
        assert_eq!(LogoImage::parse(large.as_bytes()), None);
    }

    #[test]
    fn rebuilding_again_changes_nothing() {
        let svg = r##"<?xml version="1.0"?><svg viewBox="0 0 1 1"><style>.a{fill:red}</style><path class="a" d="M0&#32;0" fill="&quot;a&amp;&quot;"/></svg>"##;
        let once = LogoImage::parse(svg.as_bytes()).unwrap();
        assert_eq!(LogoImage::parse(once.0.as_bytes()), Some(once));
    }

    /// Every logo the web application carries is one this would serve, unchanged.
    #[test]
    fn the_web_applications_logos_are_rebuilt() {
        let directory = concat!(env!("CARGO_MANIFEST_DIR"), "/../web/public/assets/markets");
        let mut files = 0;
        for entry in std::fs::read_dir(directory).unwrap() {
            let path = entry.unwrap().path();
            let svg = std::fs::read_to_string(&path).unwrap();
            let logo = LogoImage::parse(svg.trim_end().as_bytes());
            assert_eq!(
                logo.as_ref().map(LogoImage::as_str),
                Some(svg.trim_end()),
                "{}: run node scripts/market-logos.mjs --write",
                path.display()
            );
            files += 1;
        }
        assert!(files > 0);
    }
}
