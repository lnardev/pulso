import { describe, expect, it } from "vitest";
import { colorPath, detectLanguage } from "./language";

describe("detectLanguage", () => {
  it.each([
    ["/a/x.ts", "", "TypeScript"],
    ["/a/x.YML", "", "YAML"],
    ["/a/run", "#!/bin/bash\necho", "Shell Script"],
    ["/a/run", "#!/usr/bin/env python3\n", "Python"],
    ["/a/run", "#!/usr/bin/env node\n", "JavaScript"],
    ["/a/page", "<!DOCTYPE html>\n", "HTML"],
    ["/a/page", "<?php\n", "PHP"],
    ["/a/notes", "hello", "Plain Text"],
    ["/a/.d/x.unknown", "", "Plain Text"],
  ])("reads %s starting %j as %s", (path, text, name) => {
    expect(detectLanguage(path, text).name).toBe(name);
  });

  it("goes by the extension before the first line", () => {
    expect(detectLanguage("/a/x.ts", "#!/usr/bin/env node\n").name).toBe("TypeScript");
  });
});

describe("colorPath", () => {
  it("keeps the path of a file left on auto detect with a known or unknown extension", () => {
    expect(colorPath(undefined, "/a/x.scss", "")).toBe("/a/x.scss");
    expect(colorPath(undefined, "/a/x.cjs", "")).toBe("/a/x.cjs");
  });

  it("stands in a file name of the language that was chosen or read from the first line", () => {
    expect(colorPath("HTML", "/a/x.ts", "")).toBe("file.html");
    expect(colorPath("Plain Text", "/a/x.ts", "")).toBe("file.txt");
    expect(colorPath(undefined, "/a/run", "#!/bin/sh\n")).toBe("file.sh");
  });
});
