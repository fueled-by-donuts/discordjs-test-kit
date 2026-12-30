// AutoMod's regexes are Rust's (Discord's resources/auto-moderation: "Only Rust flavored regex is
// currently supported"), read here as JavaScript ones. Syntax: docs.rs/regex, "Syntax". Which patterns
// Discord takes is the test guild's of 2026-12-30; what they match is Rust's documentation, not
// checked: a rule never applies to a bot, so the contract run can't see one match.

/** `refused` is what Rust can't compile, `unread` what it may read and this doesn't. */
export type ReadRegex = { regex: RegExp } | "refused" | "unread";

/** Rust's `\w` and `\b` are about any alphabet's letters; JavaScript's are about ASCII. */
const WORD = "\\p{Alphabetic}\\p{M}\\p{Nd}\\p{Pc}\\u{200C}\\u{200D}";
const ESCAPES: Record<string, string> = {
  w: `[${WORD}]`,
  W: `[^${WORD}]`,
  d: "\\p{Nd}",
  D: "\\P{Nd}",
  b: `(?:(?<=[${WORD}])(?![${WORD}])|(?<![${WORD}])(?=[${WORD}]))`,
  B: `(?:(?<=[${WORD}])(?=[${WORD}])|(?<![${WORD}])(?![${WORD}]))`,
  A: "(?<![^])",
  z: "(?![^])",
  a: "\\x07",
};
const IN_CLASS: Record<string, string> = {
  w: WORD,
  d: "\\p{Nd}",
  D: "\\P{Nd}",
  a: "\\x07",
};
/** The ASCII classes, as in `[[:alpha:]]`. */
const POSIX: Record<string, string> = {
  alnum: "0-9A-Za-z",
  alpha: "A-Za-z",
  digit: "0-9",
  lower: "a-z",
  punct: "!-\\/:-@\\[-`\\{-~",
  space: "\\t\\n\\v\\f\\r ",
  upper: "A-Z",
  word: "0-9A-Za-z_",
  xdigit: "0-9A-Fa-f",
};

const compiles = (source: string) => {
  try {
    void new RegExp(source, "u");
    return source;
  } catch {
    return undefined;
  }
};

/** `\p{name}`: Rust names a script on its own, JavaScript as `Script=`. */
const property = (p: string, name: string) =>
  compiles(`\\${p}{${name}}`) ?? compiles(`\\${p}{Script=${name}}`);

/** Reads the escape at the start of `rest`, inside a `[…]` or not. */
function escape(rest: string, inClass: boolean) {
  const named = /^\\([pP])(?:\{([^}]*)\}|([A-Z]))/.exec(rest);
  if (named) {
    const js = property(named[1]!, named[2] ?? named[3]!);
    return js ? { js, length: named[0].length } : ("unread" as const);
  }
  const code =
    /^\\[xuU]\{([0-9A-Fa-f]{1,6})\}/.exec(rest) ??
    /^\\(?:x([0-9A-Fa-f]{2})|u([0-9A-Fa-f]{4})|U([0-9A-Fa-f]{8}))/.exec(rest);
  if (code) {
    const hex = (code[1] ?? code[2] ?? code[3])!;
    return { js: `\\u{${hex}}`, length: code[0].length };
  }
  const char = [...rest.slice(1)][0];
  if (char === undefined) return "refused" as const;
  const length = 1 + char.length;
  const js = (inClass ? IN_CLASS : ESCAPES)[char];
  if (js) return { js, length };
  if (/[sSnrtfv]/.test(char)) return { js: `\\${char}`, length };
  if (inClass && /[WbBAz]/.test(char)) return "unread" as const;
  // `\Z`, `\h`, a backreference; `\<` and `\>` are the ends of a word.
  if (/[0-9A-Za-z]/.test(char)) return "refused" as const;
  if (/[<>\s]|[^\0-\x7F]/.test(char)) return "unread" as const;
  // Any other punctuation stands for itself; JavaScript only takes the escapes it needs.
  return {
    js:
      /[\^$\\.*+?()[\]{}|/]/.test(char) || (inClass && char === "-")
        ? `\\${char}`
        : char,
    length,
  };
}

/** Reads the `[…]` at the start of `rest`. */
function characterClass(rest: string) {
  let js = rest.startsWith("[^") ? "[^" : "[";
  let at = js.length;
  for (let first = true; ; first = false) {
    const left = rest.slice(at);
    if (!left) return "refused" as const;
    if (left.startsWith("]") && !first) return { js: `${js}]`, length: at + 1 };
    const posix = /^\[:([a-z]+):\]/.exec(left);
    if (posix && POSIX[posix[1]!]) {
      js += POSIX[posix[1]!];
      at += posix[0].length;
    } else if (/^(?:\[|&&|--|~~)/.test(left)) {
      // A class in a class, and the operations between two.
      return "unread" as const;
    } else if (left.startsWith("\\")) {
      const read = escape(left, true);
      if (typeof read === "string") return read;
      js += read.js;
      at += read.length;
      // A range can't start at a set: `[\w-_]`.
      if (/^\\[dDpPsSwW]/.test(left) && /^-[^\]]/.test(rest.slice(at)))
        return "refused" as const;
    } else {
      const char = [...left][0]!;
      js += char === "]" ? "\\]" : char;
      at += char.length;
    }
  }
}

export function readRegex(pattern: string): ReadRegex {
  // Flags for the whole pattern. `x` allows spaces and `U` swaps `a+` and `a+?`.
  const flags = /^\(\?([a-zA-Z]*)(?:-([a-zA-Z]+))?\)/.exec(pattern);
  if (flags && /[^imsuUxR]/.test(flags[1]! + (flags[2] ?? "")))
    return "refused";
  if (flags && /[xUR]/.test(flags[1]!)) return "unread";
  if (flags?.[2]?.includes("u")) return "unread";
  let js = "";
  let at = flags?.[0].length ?? 0;
  while (at < pattern.length) {
    const rest = pattern.slice(at);
    let read: { js: string; length: number } | "refused" | "unread";
    if (rest.startsWith("\\")) read = escape(rest, false);
    else if (rest.startsWith("[")) read = characterClass(rest);
    // Look-around, a comment, a named backreference.
    else if (/^\(\?(?:<?[=!]|#|P[=>])/.test(rest)) read = "refused";
    else if (rest.startsWith("(?P<")) read = { js: "(?<", length: 4 };
    else if (rest.startsWith("{")) {
      const count = /^\{\d+(?:,\d*)?\}/.exec(rest)?.[0];
      read = count && js ? { js: count, length: count.length } : "refused";
    } else {
      const char = [...rest][0]!;
      read = {
        js: /[}\]]/.test(char) ? `\\${char}` : char,
        length: char.length,
      };
    }
    if (typeof read === "string") return read;
    js += read.js;
    at += read.length;
  }
  try {
    const on = flags?.[1]!.replace("u", "") ?? "";
    return { regex: new RegExp(js, `u${on}`) };
  } catch {
    // Most are mistakes in Rust too, such as an open bracket, but not all: `a++`.
    return "unread";
  }
}
