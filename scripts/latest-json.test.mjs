import { describe, expect, it } from "vitest";
import { manifest } from "./latest-json.mjs";

const FILES = [
  "Pulso_0.3.0_aarch64.app.tar.gz",
  "Pulso_0.3.0_aarch64.app.tar.gz.sig",
  "Pulso_0.3.0_x64.app.tar.gz",
  "Pulso_0.3.0_x64.app.tar.gz.sig",
  "Pulso_0.3.0_x64-setup.exe",
  "Pulso_0.3.0_x64-setup.exe.sig",
  "Pulso_0.3.0_linux_x86_64.tar.gz",
  "Pulso_0.3.0_aarch64.dmg",
];
const signatureOf = (name) => `signed ${name}\n`;
const url = (name) => `https://github.com/lnardev/pulso/releases/download/v0.3.0/${name}`;

describe("latest.json", () => {
  it("sends each system to its own file, with its signature", () => {
    const { version, platforms } = manifest("0.3.0", FILES, signatureOf);

    expect(version).toBe("0.3.0");
    expect(platforms["darwin-aarch64"]).toEqual({
      url: url("Pulso_0.3.0_aarch64.app.tar.gz"),
      signature: "signed Pulso_0.3.0_aarch64.app.tar.gz.sig",
    });
    expect(platforms["darwin-x86_64"].url).toBe(url("Pulso_0.3.0_x64.app.tar.gz"));
    expect(platforms["windows-x86_64"].url).toBe(url("Pulso_0.3.0_x64-setup.exe"));
  });

  it("tells Linux of the version, with nothing it could install", () => {
    const { platforms } = manifest("0.3.0", FILES, signatureOf);

    expect(platforms["linux-x86_64"]).toEqual({ url: url("Pulso_0.3.0_linux_x86_64.tar.gz"), signature: "unsigned" });
  });

  it.each([0, 1, 4, 5, 6])("is not written when the file %i is missing", (missing) => {
    const files = FILES.filter((_, index) => index !== missing);

    expect(() => manifest("0.3.0", files, signatureOf)).toThrow(FILES[missing]);
  });
});
