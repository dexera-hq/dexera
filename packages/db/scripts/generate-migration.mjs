import { spawnSync } from "node:child_process";

const usage = "Usage: pnpm db:generate <snake_case_name>";
const arguments_ = process.argv.slice(2).filter((argument) => argument !== "--");

if (arguments_.includes("--help") || arguments_.includes("-h")) {
  console.log(usage);
  process.exit(0);
}

const name = readName(arguments_);

if (!name) {
  console.error(`${usage}\nA descriptive migration name is required.`);
  process.exit(1);
}

if (!/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(name)) {
  console.error(`${usage}\nMigration names must use lowercase snake_case.`);
  process.exit(1);
}

const executable = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const result = spawnSync(executable, ["exec", "drizzle-kit", "generate", `--name=${name}`], {
  stdio: "inherit",
});

if (result.error) throw result.error;
process.exit(result.status ?? 1);

function readName(arguments_) {
  const nameFlagIndex = arguments_.indexOf("--name");
  if (nameFlagIndex !== -1) return arguments_[nameFlagIndex + 1];

  const inlineName = arguments_.find((argument) => argument.startsWith("--name="));
  if (inlineName) return inlineName.slice("--name=".length);

  return arguments_[0];
}
