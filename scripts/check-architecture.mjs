import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync } from "oxc-parser";
import { ResolverFactory } from "oxc-resolver";

export function boundaryError(from, to) {
  const web = "apps/web/src/";
  if (from.startsWith("packages/") && to.startsWith("apps/")) {
    return "Shared packages cannot depend on applications; move the shared contract into packages/.";
  }
  if (!from.startsWith(web) || !to.startsWith(web)) return null;
  const [source, feature] = from.slice(web.length).split("/");
  const [target, targetFeature] = to.slice(web.length).split("/");
  const allowed = {
    app: ["app", "features", "components", "lib"],
    features: ["features", "components", "lib"],
    components: ["components", "lib"],
    lib: ["lib"],
  };
  if (!allowed[source]?.includes(target)) {
    return `${source} cannot import ${target}; follow app -> features -> components -> lib (ARCHITECTURE.md).`;
  }
  if (source === "features" && target === "features" && feature !== targetFeature) {
    return "Feature siblings cannot import each other; compose them in app/ or extract a shared contract.";
  }
  const toast = "components/rare/toast/";
  const own = ["components/toast/", toast];
  const path = from.slice(web.length);
  if (to.slice(web.length).startsWith(toast) && !own.some((dir) => path.startsWith(dir))) {
    return "Show toasts through components/toast (showToast) or useOutcome, not the Rare UI toast.";
  }
  return null;
}

/**
 * Skullet stores what it shows unless told not to, so only the shared setup, which turns that
 * off, may import it (ADR 0013). Sonner is the Rare UI toast's engine, and every toast goes
 * through `components/toast`.
 */
export function packageError(from, specifier) {
  if (/^sonner(\/|$)/.test(specifier)) {
    if (from.startsWith("apps/web/src/components/rare/toast/")) return null;
    return "Only the Rare UI toast imports sonner; show toasts through components/toast.";
  }
  if (!/^skullet(\/|$)/.test(specifier)) return null;
  if (from.startsWith("apps/web/src/components/loading/")) return null;
  return "Only components/loading imports skullet; use its Loading components.";
}

/**
 * Every module a file names: imports, re-exports, `require`, dynamic `import()`, `import()`
 * types and `import x = require()`. A non-literal specifier is `null`.
 */
export function importsIn(source, filename) {
  const { program, errors } = parseSync(filename, source, { astType: "ts" });
  if (errors.length) throw new Error(`${filename}: ${errors[0].message}`);
  const imports = [];
  const specifier = (node) =>
    node?.type === "Literal" && typeof node.value === "string"
      ? node.value
      : node?.type === "TemplateLiteral" && node.expressions.length === 0
        ? node.quasis[0].value.cooked
        : null;
  function visit(node) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const child of node) visit(child);
      return;
    }
    switch (node.type) {
      case "ImportDeclaration":
      case "ExportAllDeclaration":
        imports.push(specifier(node.source));
        break;
      case "ExportNamedDeclaration":
        if (node.source) imports.push(specifier(node.source));
        break;
      case "ImportExpression":
        imports.push(specifier(node.source));
        break;
      case "CallExpression":
        if (node.callee.type === "Identifier" && node.callee.name === "require") {
          imports.push(specifier(node.arguments[0]));
        }
        break;
      case "TSImportType":
        imports.push(specifier(node.source ?? node.argument?.literal ?? node.argument));
        break;
      case "TSExternalModuleReference":
        imports.push(specifier(node.expression));
        break;
    }
    for (const [key, child] of Object.entries(node)) {
      if (key !== "parent" && child && typeof child === "object") visit(child);
    }
  }
  visit(program);
  return imports;
}

/** tsconfig.json is JSON with comments and trailing commas: a valid JavaScript expression. */
function tsconfigError(source) {
  const { program, errors } = parseSync("tsconfig.ts", `(${source}\n)`, {
    lang: "ts",
    preserveParens: false,
  });
  if (errors.length) return errors[0].message;
  const [statement] = program.body;
  if (program.body.length !== 1 || statement.expression?.type !== "ObjectExpression") {
    return "expected a JSON object";
  }
  return null;
}

function filesIn(path) {
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    const child = resolve(path, entry.name);
    return entry.isDirectory() ? filesIn(child) : /\.[cm]?[jt]sx?$/.test(child) ? [child] : [];
  });
}

function sourceAreas(root) {
  const areas = ["apps/web"];
  const packages = resolve(root, "packages");
  if (!existsSync(packages)) return areas;
  for (const entry of readdirSync(packages, { withFileTypes: true })) {
    const source = resolve(packages, entry.name, "src");
    if (entry.isDirectory() && existsSync(source) && statSync(source).isDirectory()) {
      areas.push(`packages/${entry.name}`);
    }
  }
  return areas;
}

export function checkArchitecture(checkout) {
  // The resolver answers with real paths, so compare against the real checkout path.
  const root = realpathSync(checkout);
  const errors = [];
  for (const area of sourceAreas(root)) {
    const directory = resolve(root, area);
    const configPath = resolve(directory, "tsconfig.json");
    if (!existsSync(configPath)) {
      errors.push(
        `${area}/tsconfig.json is required; add a TypeScript configuration so architecture checks can resolve this package's imports.`,
      );
      continue;
    }
    const configError = tsconfigError(readFileSync(configPath, "utf8"));
    if (configError) {
      errors.push(`${area}/tsconfig.json: ${configError}`);
      continue;
    }
    // Resolves like the bundler resolution the packages use, honoring tsconfig paths.
    const resolver = new ResolverFactory({
      tsconfig: { configFile: configPath, references: "auto" },
      extensions: [".ts", ".tsx", ".d.ts", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".json"],
      extensionAlias: {
        ".js": [".ts", ".tsx", ".d.ts", ".js"],
        ".mjs": [".mts", ".d.mts", ".mjs"],
      },
      conditionNames: ["types", "import", "default"],
    });
    if (!existsSync(resolve(directory, "src"))) {
      errors.push(
        `${area}/src is required; keep application source under src/ so architecture checks can inspect it.`,
      );
      continue;
    }
    for (const file of filesIn(resolve(directory, "src"))) {
      const sourcePath = relative(root, file).replaceAll("\\", "/");
      const source = readFileSync(file, "utf8");
      for (const specifier of importsIn(source, file)) {
        if (specifier === null) {
          errors.push(
            `${sourcePath}: use literal module paths so architecture checks can resolve imports.`,
          );
          continue;
        }
        const misuse = packageError(sourcePath, specifier);
        if (misuse) errors.push(`${sourcePath} -> ${specifier}: ${misuse}`);
        const result = resolver.resolveFileSync(file, specifier);
        if (!result.path) {
          // A missing relative module would otherwise be skipped without being checked.
          if (specifier.startsWith(".")) {
            errors.push(`${sourcePath} -> ${specifier}: cannot be resolved (${result.error}).`);
          }
          continue;
        }
        if (result.path.includes("node_modules")) continue;
        const target = relative(root, result.path).replaceAll("\\", "/");
        const problem = boundaryError(sourcePath, target);
        if (problem) errors.push(`${sourcePath} -> ${specifier}: ${problem}`);
      }
    }
  }
  return errors;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = checkArchitecture(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else console.log("Frontend and shared-package import boundaries passed.");
}
