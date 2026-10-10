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
