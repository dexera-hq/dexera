import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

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
  return null;
}

export function importsIn(source, filename) {
  const ast = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true);
  const imports = [];
  function visit(node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      imports.push(ts.isStringLiteral(node.moduleSpecifier) ? node.moduleSpecifier.text : null);
    }
    if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require"))
    ) {
      imports.push(
        node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])
          ? node.arguments[0].text
          : null,
      );
    }
    if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      imports.push(node.argument.literal.text);
    }
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      const expression = node.moduleReference.expression;
      imports.push(expression && ts.isStringLiteral(expression) ? expression.text : null);
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return imports;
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

export function checkArchitecture(root) {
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
    const config = ts.readConfigFile(configPath, ts.sys.readFile);
    if (config.error) {
      errors.push(
        `${area}/tsconfig.json: ${ts.flattenDiagnosticMessageText(config.error.messageText, " ")}`,
      );
      continue;
    }
    const parsed = ts.parseJsonConfigFileContent(
      config.config,
      ts.sys,
      directory,
      undefined,
      configPath,
    );
    // We scan src/ directly, so an empty TypeScript input set does not disable this check.
    const configErrors = parsed.errors.filter((error) => ![18002, 18003].includes(error.code));
    if (configErrors.length) {
      for (const error of configErrors) {
        errors.push(
          `${area}/tsconfig.json: ${ts.flattenDiagnosticMessageText(error.messageText, " ")}`,
        );
      }
      continue;
    }
    const { options } = parsed;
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
        const result = ts.resolveModuleName(specifier, file, options, ts.sys).resolvedModule;
        if (!result || result.resolvedFileName.includes("node_modules")) continue;
        const target = relative(root, result.resolvedFileName).replaceAll("\\", "/");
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
