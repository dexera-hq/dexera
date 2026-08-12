function literal(value) {
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean" ||
    value === null
  ) {
    return JSON.stringify(value);
  }
  throw new TypeError(`Unsupported JSON Schema literal: ${JSON.stringify(value)}`);
}

function propertyName(name) {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : JSON.stringify(name);
}

function indent(value, spaces) {
  const padding = " ".repeat(spaces);
  return value
    .split("\n")
    .map((line) => `${padding}${line}`)
    .join("\n");
}

function structurallyEqual(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function resolveAlias(schema, context, aliases) {
  return aliases.find(
    (alias) =>
      (alias.propertyName === undefined || alias.propertyName === context.propertyName) &&
      structurallyEqual(schema, alias.schema),
  )?.typeName;
}

function objectType(schema, context, aliases, references) {
  const properties = schema.properties ?? {};
  const required = new Set(schema.required ?? []);
  const lines = Object.entries(properties).map(([name, propertySchema]) => {
    const optional = required.has(name) ? "" : "?";
    const type = schemaType(propertySchema, { propertyName: name }, aliases, references);
    return `${propertyName(name)}${optional}: ${type};`;
  });

  if (schema.additionalProperties === true) {
    lines.push("[key: string]: unknown;");
  } else if (
    typeof schema.additionalProperties === "object" &&
    schema.additionalProperties !== null
  ) {
    lines.push(
      `[key: string]: ${schemaType(
        schema.additionalProperties,
        { propertyName: undefined },
        aliases,
        references,
      )};`,
    );
  }

  const body =
    lines.length === 0 ? "Record<string, unknown>" : `{\n${indent(lines.join("\n"), 2)}\n}`;
  const prohibitedCombination = schema.not?.required;
  if (!Array.isArray(prohibitedCombination) || prohibitedCombination.length === 0) {
    return body;
  }

  const alternatives = prohibitedCombination
    .map((name) => `{ ${propertyName(name)}?: never }`)
    .join(" | ");
  return `${body} & (${alternatives})`;
}

function schemaType(schema, context, aliases, references) {
  if (typeof schema === "boolean") {
    return schema ? "unknown" : "never";
  }
  if (typeof schema !== "object" || schema === null) {
    throw new TypeError("JSON Schema nodes must be objects or booleans");
  }

  if (typeof schema.$ref === "string") {
    const referencedAlias = aliases.find((alias) => alias.ref === schema.$ref)?.typeName;
    if (referencedAlias !== undefined) {
      return referencedAlias;
    }
    const referencedSchema = references.get(schema.$ref);
    if (referencedSchema === undefined) {
      throw new TypeError(`Unresolved JSON Schema reference: ${schema.$ref}`);
    }
    return schemaType(referencedSchema, context, aliases, references);
  }

  const alias = resolveAlias(schema, context, aliases);
  if (alias !== undefined) {
    return alias;
  }
  if (Object.hasOwn(schema, "const")) {
    return literal(schema.const);
  }
  if (Array.isArray(schema.enum)) {
    return schema.enum.map(literal).join(" | ");
  }
  if (Array.isArray(schema.oneOf)) {
    return schema.oneOf.map((entry) => schemaType(entry, context, aliases, references)).join(" | ");
  }
  if (Array.isArray(schema.anyOf)) {
    return schema.anyOf.map((entry) => schemaType(entry, context, aliases, references)).join(" | ");
  }
  if (Array.isArray(schema.allOf)) {
    return schema.allOf.map((entry) => schemaType(entry, context, aliases, references)).join(" & ");
  }

  switch (schema.type) {
    case "string":
      return "string";
    case "number":
    case "integer":
      return "number";
    case "boolean":
      return "boolean";
    case "null":
      return "null";
    case "array":
      if (schema.items === undefined) {
        throw new TypeError("Array schemas must declare items");
      }
      return `Array<${schemaType(schema.items, { propertyName: undefined }, aliases, references)}>`;
    case "object":
      return objectType(schema, context, aliases, references);
    default:
      throw new TypeError(`Unsupported JSON Schema type: ${String(schema.type)}`);
  }
}

export function schemaToTypeScript(name, schema, options = {}) {
  const type = schemaType(
    schema,
    { propertyName: undefined },
    options.aliases ?? [],
    options.references ?? new Map(),
  );
  return `export type ${name} = ${type};`;
}
