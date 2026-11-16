import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");
const write = (path, value) => writeFileSync(join(root, path), value);
const jsonFiles = ["package.json", "package-lock.json", "src-tauri/tauri.conf.json"];
const manifests = ["src-tauri/Cargo.toml", "cli/Cargo.toml"];
const locks = [["src-tauri/Cargo.lock", "linknest"], ["cli/Cargo.lock", "linknest-cli"]];
const version = process.argv[2];
if (version && version !== "--check") {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error("Expected a semantic version, e.g. 1.1.0");
  for (const path of jsonFiles) {
    const value = JSON.parse(read(path));
    value.version = version;
    if (path === "package-lock.json") value.packages[""].version = version;
    write(path, `${JSON.stringify(value, null, 2)}\n`);
  }
  for (const path of manifests) {
    write(path, read(path).replace(/^(\[package\][\s\S]*?\nversion = ")[^"]+("\r?$)/m, (_, prefix, suffix) => `${prefix}${version}${suffix}`));
  }
  for (const [path, name] of locks) {
    write(path, read(path).replace(new RegExp(`(\\[\\[package\\]\\]\\r?\\nname = "${name}"\\r?\\nversion = ")[^"]+("\\r?$)`, "m"), (_, prefix, suffix) => `${prefix}${version}${suffix}`));
  }
}
const expected = JSON.parse(read("package.json")).version;
const versions = [
  ...jsonFiles.map((path) => [path, JSON.parse(read(path)).version]),
  ["package-lock.json packages[root]", JSON.parse(read("package-lock.json")).packages[""].version],
  ...manifests.map((path) => [path, /^\[package\][\s\S]*?\nversion = "([^"]+)"/m.exec(read(path))?.[1]]),
  ...locks.map(([path, name]) => [path, new RegExp(`\\[\\[package\\]\\]\\r?\\nname = "${name}"\\r?\\nversion = "([^"]+)"`).exec(read(path))?.[1]]),
];
for (const [path, actual] of versions) {
  if (actual !== expected) throw new Error(`${path}: ${actual} differs from ${expected}`);
}
const tag = process.env.GITHUB_REF_TYPE === "tag" ? process.env.GITHUB_REF_NAME : undefined;
if (tag && tag !== `v${expected}`) throw new Error(`Tag ${tag} differs from v${expected}`);
console.log(`All application and CLI versions agree: ${expected}`);
