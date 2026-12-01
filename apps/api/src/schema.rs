//! Contract schemas for validated value types. Derive attributes accept only literals, so these
//! types build their schemas by hand from the Rust constants that enforce them.

use utoipa::openapi::{ObjectBuilder, Type};

/// The form public record ids (`RoomId`, `AvatarId`) take: a lowercase hyphenated UUID.
pub(crate) const UUID_PATTERN: &str =
    "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";

/// A string schema, to refine with the type's constraints.
pub(crate) fn string() -> ObjectBuilder {
    ObjectBuilder::new().schema_type(Type::String)
}

/// Makes `$type` a named component of the contract, described by `$schema`.
macro_rules! named_schema {
    ($type:ident, $schema:expr) => {
        impl utoipa::PartialSchema for $type {
            fn schema() -> utoipa::openapi::RefOr<utoipa::openapi::schema::Schema> {
                $schema.into()
            }
        }

        impl utoipa::ToSchema for $type {
            fn name() -> std::borrow::Cow<'static, str> {
                std::borrow::Cow::Borrowed(stringify!($type))
            }
        }
    };
}

pub(crate) use named_schema;

/// An enum that travels and is stored as its variants' wire names, with `ALL` (declaration
/// order), `as_str` and `parse`.
macro_rules! wire_enum {
    (
        $(#[$meta:meta])*
        $name:ident { $($(#[$variant_meta:meta])* $variant:ident = $wire:tt),* $(,)? }
    ) => {
        $(#[$meta])*
        #[derive(
            Debug,
            Clone,
            Copy,
            PartialEq,
            Eq,
            Hash,
            serde::Serialize,
            serde::Deserialize,
            utoipa::ToSchema,
            strum::VariantArray,
        )]
        pub enum $name {
            $($(#[$variant_meta])* #[serde(rename = $wire)] $variant),*
        }

        impl $name {
            pub const ALL: &[Self] = <Self as strum::VariantArray>::VARIANTS;

            /// The wire name, in paths, payloads and storage.
            pub const fn as_str(self) -> &'static str {
                match self {
                    $(Self::$variant => $wire),*
                }
            }

            pub fn parse(value: &str) -> Option<Self> {
                Self::ALL.iter().copied().find(|item| item.as_str() == value)
            }
        }
    };
}

pub(crate) use wire_enum;

/// A whole number from 1 to `$max` in a request, refused as it is read.
macro_rules! bounded {
    ($(#[$meta:meta])* $name:ident, $max:expr, $description:literal) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, serde::Deserialize)]
        #[serde(try_from = "u32")]
        pub struct $name(u32);

        impl $name {
            pub const MAX: u32 = $max;

            pub fn get(self) -> u64 {
                self.0.into()
            }
        }

        impl TryFrom<u32> for $name {
            type Error = String;

            fn try_from(value: u32) -> Result<Self, Self::Error> {
                if (1..=Self::MAX).contains(&value) {
                    Ok(Self(value))
                } else {
                    Err(format!("outside 1..={}", Self::MAX))
                }
            }
        }

        $crate::schema::named_schema!(
            $name,
            utoipa::openapi::ObjectBuilder::new()
                .schema_type(utoipa::openapi::Type::Integer)
                .minimum(Some(1))
                .maximum(Some(Self::MAX))
                .description(Some($description))
        );
    };
}

pub(crate) use bounded;

/// Text in a request, as `$tidy` leaves it: refused as it is read when that is empty or longer
/// than `$max` characters.
macro_rules! words {
    ($(#[$meta:meta])* $name:ident, $max:expr, $tidy:expr, $description:literal) => {
        $(#[$meta])*
        #[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
        #[serde(try_from = "String", into = "String")]
        pub struct $name(String);

        impl $name {
            pub const MAX_CHARS: usize = $max;

            pub fn as_str(&self) -> &str {
                &self.0
            }

            pub fn into_inner(self) -> String {
                self.0
            }
        }

        impl From<$name> for String {
            fn from(text: $name) -> Self {
                text.0
            }
        }

        impl TryFrom<String> for $name {
            type Error = String;

            fn try_from(value: String) -> Result<Self, Self::Error> {
                let text: String = $tidy(&value);
                if (1..=Self::MAX_CHARS).contains(&text.chars().count()) {
                    Ok(Self(text))
                } else {
                    Err(format!("not 1 to {} characters", Self::MAX_CHARS))
                }
            }
        }

        $crate::schema::named_schema!(
            $name,
            $crate::schema::string()
                .min_length(Some(1))
                .max_length(Some(Self::MAX_CHARS))
                .description(Some($description))
        );
    };
}

pub(crate) use words;
