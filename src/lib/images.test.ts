import { describe, expect, it } from "vitest";
import { imageType } from "./images";

describe("imageType", () => {
  it.each([
    ["a.png", "image/png"],
    ["/x/Photo.JPEG", "image/jpeg"],
    ["favicon.ICO", "image/x-icon"],
    ["v.svg", "image/svg+xml"],
  ])("tells %s", (path, type) => expect(imageType(path)).toBe(type));

  it.each(["notes.md", "png", "archive.png.zip", ""])("leaves %j to the text view", (path) => expect(imageType(path)).toBeNull());
});
