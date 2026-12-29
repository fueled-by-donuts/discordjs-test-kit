import { createHash } from "node:crypto";

/**
 * A PNG, a JPEG, a GIF or a WebP, up to where the picture itself begins. As an app's icon, the test
 * guild refused a file cut before that and took a PNG cut after it (2026-12-26).
 */
const PICTURE =
  /^(?:\x89PNG.*IDAT|\xff\xd8\xff.*\xff\xda|GIF8.*,|RIFF.{4}WEBPVP8)/s;

/** Whether a data URI holds a GIF of several frames: the test guild called one with a single frame still (2026-12-29). */
export function isAnimated(uri: unknown): boolean {
  const gif = Buffer.from(String(uri).split(",")[1] ?? "", "base64");
  if (gif.toString("latin1", 0, 4) !== "GIF8") return false;
  const colorTable = (flags = 0) => (flags & 0x80 ? 6 << (flags & 7) : 0);
  let at = 13 + colorTable(gif[10]);
  const skipBlocks = () => {
    while (gif[at]) at += gif[at]! + 1;
    at += 1;
  };
  let frames = 0;
  while (gif[at] === 0x21 || gif[at] === 0x2c) {
    if (gif[at] === 0x2c) {
      frames += 1;
      at += 11 + colorTable(gif[at + 9]);
    } else at += 2;
    skipBlocks();
  }
  return frames > 1;
}

/**
 * What a picture in a request changes: its new hash, null to take the picture away, or undefined to
 * leave it alone. `broken` is a data URI without a picture in it, whatever type it claims. Checked
 * on the test guild on 2026-12-26, where the same image gave the same hash too.
 */
export function pictureFrom(value: unknown): {
  hash?: string | null;
  broken?: true;
} {
  if (value === null || value === "") return { hash: null };
  if (typeof value !== "string" || !value.startsWith("data:")) return {};
  const image = Buffer.from(value.slice(value.indexOf(",") + 1), "base64");
  if (!PICTURE.test(image.toString("latin1")))
    return { hash: null, broken: true };
  return { hash: createHash("md5").update(image).digest("hex") };
}
