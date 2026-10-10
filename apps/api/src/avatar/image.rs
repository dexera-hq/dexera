//! Picture validation. Only PNG, JPEG and WebP are accepted, recognized by their leading bytes
//! rather than by anything the client claims, and served back with that type, `nosniff` and a
//! sandboxing policy, so an upload can never be served as a document or a script. SVG is
//! refused: it can carry script.

use base64::{Engine, engine::general_purpose::STANDARD};

/// Largest picture stored, in bytes. The browser scales pictures to well under this.
pub const MAX_AVATAR_BYTES: usize = 64 * 1024;
/// The longest base64 text that can decode to `MAX_AVATAR_BYTES`.
pub const MAX_AVATAR_BASE64: usize = MAX_AVATAR_BYTES.div_ceil(3) * 4;
/// Holds the largest valid upload with room for its JSON wrapping.
pub const AVATAR_BODY_LIMIT_BYTES: usize = MAX_AVATAR_BASE64 + 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageKind {
    Png,
    Jpeg,
    Webp,
}

impl ImageKind {
    pub const fn content_type(self) -> &'static str {
        match self {
            Self::Png => "image/png",
            Self::Jpeg => "image/jpeg",
            Self::Webp => "image/webp",
        }
    }

    /// The kind the bytes start like, if any.
    fn sniff(bytes: &[u8]) -> Option<Self> {
        if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            Some(Self::Png)
        } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
            Some(Self::Jpeg)
        } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
            Some(Self::Webp)
        } else {
            None
        }
    }
}

/// A validated picture: a recognized image type within the size limit.
#[derive(Clone, PartialEq, Eq)]
pub struct AvatarImage {
    pub kind: ImageKind,
    pub bytes: Vec<u8>,
}

impl AvatarImage {
    /// Decodes an upload (standard base64) and checks its type and size.
    pub fn parse(base64: &str) -> Option<Self> {
        if base64.len() > MAX_AVATAR_BASE64 {
            return None;
        }
        let bytes = STANDARD.decode(base64).ok()?;
        Self::from_bytes(bytes)
    }

    /// Checks raw bytes, as uploaded or as read back from storage, whose stored type is never
    /// trusted on its own.
    pub fn from_bytes(bytes: Vec<u8>) -> Option<Self> {
        if bytes.is_empty() || bytes.len() > MAX_AVATAR_BYTES {
            return None;
        }
        Some(Self {
            kind: ImageKind::sniff(&bytes)?,
            bytes,
        })
    }
}

impl std::fmt::Debug for AvatarImage {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            formatter,
            "AvatarImage({:?}, {} bytes)",
            self.kind,
            self.bytes.len()
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_image_types_within_the_limit_pass() {
        let png = [b"\x89PNG\r\n\x1a\n".as_slice(), &[0; 8]].concat();
        let jpeg = [0xff, 0xd8, 0xff, 0xe0, 0, 0];
        let webp = *b"RIFF\0\0\0\0WEBPVP8 ";
        for (bytes, kind) in [
            (png.clone(), ImageKind::Png),
            (jpeg.to_vec(), ImageKind::Jpeg),
            (webp.to_vec(), ImageKind::Webp),
        ] {
            let image = AvatarImage::parse(&STANDARD.encode(&bytes)).unwrap();
            assert_eq!(image.kind, kind);
            assert_eq!(AvatarImage::from_bytes(bytes), Some(image));
        }
        for invalid in [
            STANDARD.encode(b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>"),
            STANDARD.encode(b"GIF89a"),
            String::new(),
            "not base64!".to_owned(),
        ] {
            assert!(AvatarImage::parse(&invalid).is_none(), "{invalid}");
        }
        let largest = [png.as_slice(), &vec![0; MAX_AVATAR_BYTES - png.len()]].concat();
        let encoded = STANDARD.encode(&largest);
        assert!(encoded.len() <= MAX_AVATAR_BASE64);
        assert!(AvatarImage::parse(&encoded).is_some());
        let too_large = [largest.as_slice(), &[0]].concat();
        assert!(AvatarImage::parse(&STANDARD.encode(too_large)).is_none());
    }
}
