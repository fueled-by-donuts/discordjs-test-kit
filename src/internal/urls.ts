import type { Problem } from "./limits.js";

/** The links an embed or a button opens. */
export const WEB = ["http", "https"];

const LABEL = /^[a-z\d]([a-z\d-]*[a-z\d])?$/i;

/**
 * Whether `host` is one Discord takes in a link. The test guild took localhost, IP addresses,
 * example.test and exämple.com, and refused `example`, `a.b`, `example.c0m`, `under_score.com` and
 * `-a.com` (2026-12-29).
 */
function isHost(host: string): boolean {
  if (host === "localhost" || host.startsWith("[")) return true;
  if (/^\d+(\.\d+){3}$/.test(host)) return true;
  const labels = host.replace(/\.$/, "").split(".");
  const last = labels.at(-1)!;
  return (
    labels.length > 1 &&
    labels.every((label) => LABEL.test(label)) &&
    /^([a-z]{2,}|xn--.+)$/i.test(last)
  );
}

function isWellFormed(url: string): boolean {
  const [, scheme, rest] = /^([a-z]+):\/\/(.*)$/i.exec(url) ?? [];
  if (!scheme || /\s/.test(url)) return false;
  // discord://-/settings has no host to check.
  if (scheme.toLowerCase() === "discord") return true;
  const asWeb = `http://${rest}`;
  return URL.canParse(asWeb) && isHost(new URL(asWeb).hostname);
}

/**
 * What the test guild answered for a url it refused (2026-12-29). `schemes` are the ones it names in
 * the refusal; without them it's a picture's, whose refusal names none.
 */
export function urlProblem(
  path: Problem["path"],
  value: unknown,
  schemes: string[] = [],
): Problem[] {
  const url = String(value).trim();
  const allowed = schemes.length ? schemes : WEB;
  const scheme = url.split("://")[0]!.toLowerCase();
  // ftp://a.com has the wrong scheme only; ftp://a.b isn't well formed either (2026-12-31).
  const malformed = {
    path,
    code: "URL_TYPE_INVALID_URL",
    message: "Not a well formed URL.",
  };
  const problems = isWellFormed(url) ? [] : [malformed];
  if (allowed.includes(scheme)) return problems;
  if (!schemes.length) return [malformed];
  return [
    {
      path,
      code: "URL_TYPE_INVALID_SCHEME",
      message: `Scheme "${scheme}" is not supported. Scheme must be one of (${schemes.map((s) => `'${s}'`).join(", ")}).`,
    },
    ...problems,
  ];
}
