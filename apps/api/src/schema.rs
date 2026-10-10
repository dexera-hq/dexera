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
