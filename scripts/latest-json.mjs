// Writes the file the installed apps read to learn of a newer release.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const DOWNLOADS = "https://github.com/lnardev/pulso/releases/download";

/** The file each system installs, and whether it carries a signature. */
const SYSTEMS = [
  ["darwin-aarch64", (version) => `Pulso_${version}_aarch64.app.tar.gz`, true],
  ["darwin-x86_64", (version) => `Pulso_${version}_x64.app.tar.gz`, true],
  ["windows-x86_64", (version) => `Pulso_${version}_x64-setup.exe`, true],
  // Linux cannot install it: the entry only lets it learn of the version.
  ["linux-x86_64", (version) => `Pulso_${version}_linux_x86_64.tar.gz`, false],
];

export function manifest(version, files, signatureOf) {
  const present = (name) => {
    if (!files.includes(name)) throw new Error(`the release has no ${name}`);
    return name;
  };
  const platforms = SYSTEMS.map(([system, fileOf, signed]) => {
    const file = present(fileOf(version));
    const signature = signed ? signatureOf(present(`${file}.sig`)).trim() : "unsigned";
    return [system, { url: `${DOWNLOADS}/v${version}/${file}`, signature }];
  });
  return { version, platforms: Object.fromEntries(platforms) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [folder, version] = process.argv.slice(2);
  const found = manifest(version, readdirSync(folder), (name) => readFileSync(join(folder, name), "utf8"));
  writeFileSync(join(folder, "latest.json"), `${JSON.stringify(found, null, 2)}\n`);
}
