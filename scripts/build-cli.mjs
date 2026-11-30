import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const debug = process.argv.includes("--debug");
function run(args) {
  const result = spawnSync("cargo", args, {
    cwd: root,
    stdio: "inherit",
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
const rust = spawnSync("rustc", ["-vV"], { encoding: "utf8" });
if (rust.error || rust.status !== 0) throw rust.error ?? new Error(rust.stderr);
const host = /^host: (.+)$/m.exec(rust.stdout)?.[1];
const target = process.env.TAURI_ENV_TARGET_TRIPLE || host;
if (!target || target.includes("universal")) throw new Error("Build the CLI for a concrete Rust target.");
const args = ["build", "--manifest-path", "cli/Cargo.toml", "--locked"];
if (!debug) args.push("--release");
if (target !== host) args.push("--target", target);
run(args);
const targetDirectory = resolve(root, process.env.CARGO_TARGET_DIR || "cli/target");
const suffix = target.includes("windows") ? ".exe" : "";
const binary = join(targetDirectory, ...(target !== host ? [target] : []), debug ? "debug" : "release", `linknest-cli${suffix}`);
const binaries = join(root, "src-tauri", "binaries");
const resources = join(root, "src-tauri", "resources");
const destination = target.includes("windows")
  ? join(resources, "linknest-cli.bin")
  : join(binaries, `linknest-cli-${target}${suffix}`);
mkdirSync(dirname(destination), { recursive: true });
copyFileSync(binary, destination);
const linuxBundleBinary = resolve(root, "src-tauri/target/release/linknest-cli");
if (target.includes("windows")) {
  rmSync(join(binaries, `linknest-cli-${target}${suffix}`), { force: true });
  rmSync(resolve(root, "src-tauri/resources/linknest-cli.exe"), { force: true });
  rmSync(`${linuxBundleBinary}.exe`, { force: true });
} else if (target.includes("linux")) {
  mkdirSync(dirname(linuxBundleBinary), { recursive: true });
  copyFileSync(binary, linuxBundleBinary);
}
console.log(`CLI ready: ${destination}`);
