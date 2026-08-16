import { compile } from "@inlang/paraglide-js";

await compile({
  project: "../../packages/localization/project.inlang",
  outdir: "./src/paraglide",
  cleanOutdir: false,
  strategy: ["baseLocale"],
  emitTsDeclarations: true,
});
