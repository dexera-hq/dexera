/**
 * TypeScript declarations for the API's OpenAPI document: `paths`, `components` and
 * `operations`, in the shape openapi-typescript 7 defined, which `@dexera/api-client` uses.
 *
 * The document is the one Rust exports, so this covers the OpenAPI features utoipa emits for
 * it and refuses anything else rather than guess a type. It is plain string building, so it
 * needs no compiler API and works with any TypeScript version.
 */

const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];
const PARAMETER_LOCATIONS = ["query", "header", "path", "cookie"];
const IDENTIFIER = /^[A-Za-z_$][A-Za-z_$0-9]*$/;
const LINE_BREAK = /\r?\n/g;

// A small type tree, printed the way TypeScript's emitter prints the equivalent nodes.
const keyword = (name) => ({ kind: "keyword", name });
const STRING = keyword("string");
const NUMBER = keyword("number");
const BOOLEAN = keyword("boolean");
const NULL = keyword("null");
const NEVER = keyword("never");
const UNKNOWN = keyword("unknown");
const text = (value) => ({ kind: "text", value });
const literal = (value) => text(JSON.stringify(value));
const record = (value) => text(`Record<string, ${print(value, "")}>`);

/** Repeated keywords (`null | null`) collapse; references and literals never do. */
function dedupe(types) {
  const seen = new Set();
  return types.filter((type) => {
    if (type.kind !== "keyword") return true;
    if (seen.has(type.name)) return false;
    seen.add(type.name);
    return true;
  });
}

function union(types) {
  if (types.length === 0) return NEVER;
  if (types.length === 1) return types[0];
  return { kind: "union", types: dedupe(types) };
}

function intersection(types) {
  if (types.length === 0) return NEVER;
  if (types.length === 1) return types[0];
  return { kind: "intersection", types: dedupe(types) };
}

const object = (members) => ({ kind: "object", members });
const property = (name, type, { optional = false, comment } = {}) => ({
  name,
  type,
  optional,
  comment,
});

/** A property key as TypeScript prints it: identifiers bare, numeric keys as numbers. */
function propertyName(name) {
  if (String(Number(name)) === name && name[0] !== "-") return name;
  return IDENTIFIER.test(name) ? name : JSON.stringify(name);
}

function print(type, indent) {
  switch (type.kind) {
    case "keyword":
      return type.name;
    case "text":
      return type.value;
    case "array": {
      const element = print(type.element, indent);
      return ["union", "intersection"].includes(type.element.kind)
        ? `(${element})[]`
        : `${element}[]`;
    }
    case "union":
    case "intersection":
      return type.types
        .map((member) => {
          const printed = print(member, indent);
          return ["union", "intersection"].includes(member.kind) ? `(${printed})` : printed;
        })
        .join(type.kind === "union" ? " | " : " & ");
    case "object":
      if (!type.members.length) return "{}";
      return `{\n${printMembers(type.members, `${indent}    `)}${indent}}`;
    default:
      throw new Error(`Unknown type node ${type.kind}`);
  }
}

function printMembers(members, indent) {
  return members
    .map((member) => {
      const comment = member.comment ? printComment(member.comment, indent) : "";
      const key = member.index ? `[${member.index}: string]` : propertyName(member.name);
      const optional = member.optional ? "?" : "";
      return `${comment}${indent}${key}${optional}: ${print(member.type, indent)};\n`;
    })
    .join("");
}

function printComment(lines, indent) {
  const body =
    lines.length === 1 && !lines[0].includes("\n")
      ? `* ${lines[0]} `
      : `*\n * ${lines.join("\n * ")}\n `;
  const escaped = body.replace(/\*\//g, "*\\/");
  return `${indent}/*${escaped.split("\n").join(`\n${indent}`)}*/\n`;
}

/** The JSDoc lines for a schema, parameter, response or operation. */
function comment(node) {
  if (!node || typeof node !== "object" || Array.isArray(node)) return undefined;
  const continued = (value) => String(value).trim().replace(LINE_BREAK, "\n *     ");
  const serialized = (value) =>
    continued(typeof value === "object" ? JSON.stringify(value, null, 2) : value);
  const lines = [];
  if (node.title) lines.push(continued(node.title));
  if (node.summary) lines.push(continued(node.summary));
  if (node.format) lines.push(`Format: ${node.format}`);
  if (node.deprecated) lines.push("@deprecated");
  for (const field of ["description", "default", "example"]) {
    if (node[field] === undefined) continue;
    if (node[field] === "" && field === "description") continue;
    lines.push(`@${field} ${serialized(node[field])}`);
  }
  if (Array.isArray(node.examples)) {
    for (const example of node.examples) lines.push(`@example ${serialized(example)}`);
  }
  if (node.enum) {
    const type = Array.isArray(node.type) ? node.type.join("|") : (node.type ?? "unknown");
    lines.push(`@enum {${type}${node.nullable ? "|null" : ""}}`);
  }
  return lines.length ? lines : undefined;
}

function pointer(ref) {
  if (!ref.startsWith("#/")) throw new Error(`Only local $refs are supported: ${ref}`);
  return ref
    .slice(2)
    .split("/")
    .map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"));
}

/** `#/components/schemas/Name` -> `components["schemas"]["Name"]`. */
function reference(ref) {
  const [root, ...rest] = pointer(ref);
  const segments = rest.filter((segment, index) => index < 2 || segment !== "properties");
  return text(`${root}${segments.map((segment) => `[${JSON.stringify(segment)}]`).join("")}`);
}

function resolve(document, ref) {
  let node = document;
  for (const part of pointer(ref)) {
    node = node?.[part];
    if (node === undefined) throw new Error(`Unresolvable $ref ${ref}`);
  }
  return node;
}

const UNSUPPORTED_SCHEMA_KEYS = [
  "const",
  "prefixItems",
  "patternProperties",
  "$defs",
  "nullable",
  "readOnly",
  "writeOnly",
];

function schemaType(schema, context) {
  if (schema === undefined || schema === false) return NEVER;
  if (schema === true) return UNKNOWN;
  if (typeof schema !== "object" || Array.isArray(schema)) {
    throw new Error(`Expected a schema object at ${context.path}`);
  }
  if ("$ref" in schema) return reference(schema.$ref);
  for (const key of UNSUPPORTED_SCHEMA_KEYS) {
    if (key in schema) throw new Error(`Unsupported schema keyword "${key}" at ${context.path}`);
  }
  if (
    Array.isArray(schema.enum) &&
    schema.type !== "object" &&
    !("properties" in schema) &&
    !("additionalProperties" in schema)
  ) {
    const values = schema.enum.map(literal);
    if (Array.isArray(schema.type) && schema.type.includes("null")) values.push(NULL);
    return union(values);
  }

  let result;
  const core = coreType(schema, context);
  const allOf = (schema.allOf ?? []).map((item) => {
    if ("$ref" in item) {
      const resolved = resolve(context.document, item.$ref);
      const required = (schema.required ?? []).filter((key) => resolved.properties?.[key]);
      if (required.length) throw new Error(`Unsupported allOf narrowing at ${context.path}`);
      if (context.discriminators[item.$ref]) {
        throw new Error(`Unsupported allOf of a discriminated schema at ${context.path}`);
      }
      return schemaType(item, context);
    }
    if (item.discriminator) throw new Error(`Unsupported allOf discriminator at ${context.path}`);
    return schemaType(
      { ...item, required: [...(schema.required ?? []), ...(item.required ?? [])] },
      context,
    );
  });
  if (core || allOf.length) {
    result = intersection([
      ...(core ? [core] : []),
      ...(allOf.length ? [intersection(allOf)] : []),
    ]);
  }
  const anyOf = (schema.anyOf ?? []).map((item) => schemaType(item, context));
  if (anyOf.length) result = union([...(result ? [result] : []), ...anyOf]);
  const oneOf = (schema.oneOf ?? []).map((item) => schemaType(item, context));
  if (oneOf.length) {
    // Only keywords count as primitive here; literal and reference branches intersect.
    const primitive = oneOf.every((type) => type.kind === "keyword");
    result = primitive
      ? union([...(result ? [result] : []), ...oneOf])
      : intersection([...(result ? [result] : []), union(oneOf)]);
  }
  return result ?? ("type" in schema ? record(NEVER) : UNKNOWN);
}

function coreType(schema, context) {
  if (schema.type) {
    if (Array.isArray(schema.type)) {
      if (schema.oneOf) throw new Error(`Unsupported type list with oneOf at ${context.path}`);
      return union(
        schema.type.map((type) =>
          type === "null" ? NULL : schemaType({ ...schema, type }, context),
        ),
      );
    }
    switch (schema.type) {
      case "null":
        return NULL;
      case "string":
        return STRING;
      case "number":
      case "integer":
        return NUMBER;
      case "boolean":
        return BOOLEAN;
      case "array": {
        if (Array.isArray(schema.items)) throw new Error(`Unsupported tuple at ${context.path}`);
        let element = schema.items ? schemaType(schema.items, context) : UNKNOWN;
        if (schema.items?.type === "array") element = { kind: "array", element };
        return element.kind === "array" ? element : { kind: "array", element };
      }
      case "object":
        break;
      default:
        throw new Error(`Unsupported type "${schema.type}" at ${context.path}`);
    }
  }
  const members = Object.entries(schema.properties ?? {}).map(([name, value]) => {
    if (typeof value !== "object" || Array.isArray(value)) {
      throw new Error(`Invalid property ${name} at ${context.path}`);
    }
    return property(
      name,
      "$ref" in value
        ? reference(value.$ref)
        : schemaType(value, { ...context, path: `${context.path}/${name}` }),
      {
        // A property with a default is always present in what the API sends, but a client
        // may leave it out of a parameter or request body.
        optional:
          !schema.required?.includes(name) &&
          !(value.default !== undefined && !/\/(parameters|requestBody)(\/|$)/.test(context.path)),
        comment: comment(value),
      },
    );
  });
  const extra = schema.additionalProperties;
  if (extra === true || (typeof extra === "object" && extra !== null)) {
    throw new Error(`Unsupported additionalProperties at ${context.path}`);
  }
  return members.length ? object(members) : undefined;
}

/**
 * Each schema a discriminator maps to is narrowed: the tag property becomes required and its
 * enum lists the mapped values, so `kind: "alert"` picks its branch of the union. This changes
 * a copy of the document only.
 */
function applyDiscriminators(document) {
  const discriminators = {};
  const visit = (node, path) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach((child, index) => visit(child, [...path, index]));
      return;
    }
    if (node.discriminator?.propertyName) {
      const { propertyName, mapping = {} } = node.discriminator;
      discriminators[`#/${path.join("/")}`] = node.discriminator;
      // Each branch is tagged with its schema name unless the mapping names its values.
      const inferred = new Map();
      for (const item of node.oneOf ?? []) {
        if (item.$ref) inferred.set(item.$ref, [item.$ref.split("/").pop()]);
      }
      const defined = new Map();
      for (const [value, ref] of Object.entries(mapping)) {
        defined.set(ref, [...(defined.get(ref) ?? []), value]);
      }
      for (const ref of new Set([...inferred.keys(), ...defined.keys()])) {
        const mapped = defined.get(ref) ?? inferred.get(ref);
        const target = resolve(document, ref);
        if (target.type !== "object" || target.allOf) {
          throw new Error(`Unsupported discriminator target ${ref}`);
        }
        target.properties ??= {};
        target.required ??= [];
        if (!target.required.includes(propertyName)) target.required.push(propertyName);
        const previous = target.properties[propertyName];
        target.properties[propertyName] = {
          type: "string",
          enum: mapped,
          description: previous?.description
            ? `${previous.description} (narrowed to the discriminator's values)`
            : "The discriminator's values for this schema.",
        };
      }
    }
    for (const [key, child] of Object.entries(node)) visit(child, [...path, key]);
  };
  visit(document, []);
  return discriminators;
}

function parametersType(parameters, context) {
  const locations = PARAMETER_LOCATIONS.map((location) => {
    const members = parameters
      .filter((parameter) => parameter.in === location)
      .map((parameter) => {
        if (parameter.$ref) throw new Error(`Unsupported parameter $ref at ${context.path}`);
        return property(
          parameter.name,
          parameter.schema
            ? schemaType(parameter.schema, {
                ...context,
                path: `${context.path}/parameters/${location}/${parameter.name}`,
              })
            : STRING,
          { optional: location !== "path" && !parameter.required, comment: comment(parameter) },
        );
      });
    return property(location, members.length ? object(members) : NEVER, {
      optional: members.every((member) => member.optional),
    });
  });
  return property("parameters", object(locations));
}

function contentType(content, context) {
  return object(
    Object.entries(content).map(([type, media]) => {
      if (media.$ref) throw new Error(`Unsupported media type $ref at ${context.path}`);
      return property(type, media.schema ? schemaType(media.schema, context) : UNKNOWN, {
        comment: comment(media),
      });
    }),
  );
}

function responseType(response, context) {
  const headers = Object.entries(response.headers ?? {}).map(([name, header]) => {
    if (header.$ref || !header.schema) {
      throw new Error(`Unsupported response header ${name} at ${context.path}`);
    }
    return property(name, schemaType(header.schema, context), {
      optional: !header.required,
      comment: comment(header),
    });
  });
  headers.push({ index: "name", type: UNKNOWN });
  return object([
    property("headers", object(headers)),
    response.content
      ? property("content", contentType(response.content, context))
      : property("content", NEVER, { optional: true }),
  ]);
}

function operationType(operation, context) {
  const members = [parametersType(operation.parameters ?? [], context)];
  const body = operation.requestBody;
  if (body) {
    if (body.$ref) throw new Error(`Unsupported request body $ref at ${context.path}`);
    members.push(
      property(
        "requestBody",
        object([
          property(
            "content",
            contentType(body.content, { ...context, path: `${context.path}/requestBody` }),
          ),
        ]),
        {
          optional: !body.required,
          comment: comment(body),
        },
      ),
    );
  } else {
    members.push(property("requestBody", NEVER, { optional: true }));
  }
  const responses = Object.entries(operation.responses ?? {}).map(([status, response]) => {
    if (response.$ref) throw new Error(`Unsupported response $ref at ${context.path}`);
    return property(status, responseType(response, context), { comment: comment(response) });
  });
  members.push(property("responses", responses.length ? object(responses) : NEVER));
  return object(members);
}

/** The declaration file for an OpenAPI 3.1 document, ending with a newline. */
export function openapiTypes(source) {
  const document = structuredClone(source);
  const discriminators = applyDiscriminators(document);
  const context = { document, discriminators, path: "#" };
  for (const key of Object.keys(document.components ?? {})) {
    if (!["schemas", "securitySchemes"].includes(key)) {
      throw new Error(`Unsupported components section "${key}"`);
    }
  }
  if (document.webhooks) throw new Error("Unsupported webhooks");

  const operations = [];
  const paths = Object.entries(document.paths ?? {}).map(([url, item]) => {
    if (item.$ref) throw new Error(`Unsupported path item $ref at ${url}`);
    const members = [parametersType(item.parameters ?? [], { ...context, path: url })];
    for (const method of METHODS) {
      const operation = item[method];
      if (!operation) {
        members.push(property(method, NEVER, { optional: true }));
        continue;
      }
      if (!operation.operationId) throw new Error(`${method} ${url} needs an operationId`);
      const parameters = new Map();
      for (const parameter of [...(item.parameters ?? []), ...(operation.parameters ?? [])]) {
        parameters.set(`${parameter.in}-${parameter.name}`, parameter);
      }
      const id = operation.operationId.replaceAll("#", "/");
      operations.push(
        property(
          id,
          operationType(
            { ...operation, parameters: [...parameters.values()] },
            { ...context, path: `${url}/${method}` },
          ),
        ),
      );
      members.push(
        property(method, reference(`#/operations/${id}`), { comment: comment(operation) }),
      );
    }
    return property(url, object(members));
  });

  const schemas = Object.entries(document.components?.schemas ?? {}).map(([name, schema]) =>
    property(name, schemaType(schema, { ...context, path: `#/components/schemas/${name}` }), {
      comment: comment(schema),
    }),
  );
  const components = [
    property("schemas", schemas.length ? object(schemas) : NEVER),
    ...["responses", "parameters", "requestBodies", "headers", "pathItems"].map((key) =>
      property(key, NEVER),
    ),
  ];

  const declare = (name, members) =>
    members.length
      ? `export interface ${name} {\n${printMembers(members, "    ")}}\n`
      : `export type ${name} = Record<string, never>;\n`;
  return [
    declare("paths", paths),
    declare("webhooks", []),
    declare("components", components),
    declare("$defs", []),
    declare("operations", operations),
  ].join("");
}
