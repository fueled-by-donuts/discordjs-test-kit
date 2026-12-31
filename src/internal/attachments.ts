import { randomBytes } from "node:crypto";
import { basename, extname } from "node:path";
import {
  AttachmentFlags,
  MessageFlags,
  type APIAttachment,
  type APIEmbed,
  type APIMessage,
  type ComponentType,
} from "discord-api-types/v10";
import { childrenOf } from "./component-tree.js";
import { snowflake } from "./snowflake.js";

// The files on a message. Discord's docs (resources/message#attachment-object, reference#uploading-files)
// don't say how a file is named, typed or hidden behind the embed that shows it: all of it is what the
// test guild answered on 2026-12-26, unless marked inferred.

/** A file as it's uploaded. */
export interface UploadedFile {
  name: string;
  data: Uint8Array;
  /** What a test says Discord calls it, for an extension that isn't in `CONTENT_TYPES`. */
  contentType?: string | undefined;
}

/** What a request's `attachments` entry says about its file. Discord ignores any other key. */
export interface AttachmentEntry {
  id?: string | number | null;
  filename?: string | null;
  title?: string | null;
  description?: string | null;
  is_spoiler?: boolean | null;
  waveform?: string | null;
  duration_secs?: number | null;
}

/** A file on a message, or on its way onto one: it has no url until its channel is known. */
export interface MessageFile {
  attachment: APIAttachment;
  /** The name it was uploaded under, which an `attachment://` url can use too. */
  uploadedAs: string;
  data: Uint8Array;
}

/** What Discord serves a file as, by extension, for each extension the test guild was asked about. */
export const CONTENT_TYPES = new Map(
  Object.entries({
    // Discord gives these no type, whatever the upload said.
    "": "jsonl ndjson conf cfg env",
    "text/plain; charset=utf-8":
      "txt log yaml yml toml ini scss tsx jsx cs go php lua kt swift",
    "text/markdown; charset=utf-8": "md",
    "text/csv; charset=utf-8": "csv",
    "text/tab-separated-values; charset=utf-8": "tsv",
    "text/html; charset=utf-8": "html",
    "text/css; charset=utf-8": "css",
    "text/javascript; charset=utf-8": "js mjs",
    "text/vnd.trolltech.linguist; charset=utf-8": "ts",
    "text/x-python; charset=utf-8": "py",
    "text/x-java; charset=utf-8": "java",
    "text/x-csrc; charset=utf-8": "c",
    "text/x-c++src; charset=utf-8": "cpp",
    "text/x-chdr; charset=utf-8": "h",
    "text/x-sh; charset=utf-8": "sh",
    "text/x-diff; charset=utf-8": "diff patch",
    "text/calendar; charset=utf-8": "ics",
    "application/json; charset=utf-8": "json",
    "application/xml; charset=utf-8": "xml",
    "application/sql; charset=utf-8": "sql",
    "application/x-ruby; charset=utf-8": "rb",
    "application/rls-services+xml; charset=utf-8": "rs",
    "application/pdf": "pdf",
    "application/rtf": "rtf",
    "application/msword": "doc",
    "application/vnd.ms-excel": "xls",
    "application/vnd.ms-powerpoint": "ppt",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
      "docx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation":
      "pptx",
    "application/vnd.oasis.opendocument.text": "odt",
    "application/epub+zip": "epub",
    "application/zip": "zip",
    "application/x-gzip": "gz",
    "application/x-tar": "tar",
    "application/x-7z-compressed": "7z",
    "application/vnd.rar": "rar",
    "application/java-archive": "jar",
    "application/vnd.android.package-archive": "apk",
    "application/wasm": "wasm",
    "application/octet-stream": "bin",
    "application/x-msdos-program": "exe dll",
    "application/x-iso9660-image": "iso",
    "application/x-bittorrent": "torrent",
    "image/png": "png",
    "image/jpeg": "jpg jpeg",
    "image/gif": "gif",
    "image/webp": "webp",
    "image/avif": "avif",
    "image/heic": "heic",
    "image/bmp": "bmp",
    "image/tiff": "tiff",
    "image/vnd.microsoft.icon": "ico",
    "image/svg+xml; charset=utf-8": "svg",
    "image/vnd.adobe.photoshop": "psd",
    "audio/mpeg": "mp3",
    "audio/ogg": "ogg oga opus",
    "audio/x-wav": "wav",
    "audio/flac": "flac",
    "audio/mp4": "m4a",
    "audio/aac": "aac",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
    "video/x-matroska": "mkv",
    "video/x-msvideo": "avi",
    "font/woff2": "woff2",
    "font/ttf": "ttf",
  }).flatMap(([type, extensions]) =>
    extensions.split(" ").map((extension) => [extension, type] as const),
  ),
);

/**
 * The name Discord stores `name` under: ASCII letters, digits, `_`, `.` and `-`, with spaces and
 * slashes as `_`. A name with nothing left gets a random one: `日本.txt` became `2871f2674965103b.txt`.
 */
function storedName(name: string): string {
  const extension = extname(name);
  const cleaned = name
    .normalize("NFKD")
    .replaceAll(/\P{ASCII}/gu, "")
    .split(/[\s/]+/)
    .filter(Boolean)
    .join("_")
    .replaceAll(/[^\w.-]/g, "")
    .replaceAll(/^[._]+|[._]+$/g, "");
  return cleaned && cleaned !== extension.slice(1)
    ? cleaned
    : randomBytes(8).toString("hex") + extension;
}

/**
 * `file` as Discord keeps it. The type goes by the stored name's extension, whatever the upload
 * said, and a name without one has no type. When the stored name isn't the uploaded one, the uploaded
 * one becomes the title, unless `entry` has a title.
 */
export function messageFile(
  file: UploadedFile,
  entry: AttachmentEntry = {},
): MessageFile {
  const filename = storedName(entry.filename ?? file.name);
  const extension = extname(filename).slice(1).toLowerCase();
  const type = extension && (CONTENT_TYPES.get(extension) ?? file.contentType);
  const title =
    entry.title ??
    (filename === file.name
      ? undefined
      : basename(file.name, extname(file.name)));
  return {
    uploadedAs: file.name,
    data: file.data,
    attachment: {
      id: snowflake(),
      filename,
      ...(title ? { title } : {}),
      ...(entry.description ? { description: entry.description } : {}),
      ...(type ? { content_type: type } : {}),
      size: file.data.byteLength,
      url: "",
      proxy_url: "",
      ...(entry.is_spoiler || filename.startsWith("SPOILER_")
        ? { flags: AttachmentFlags.IsSpoiler }
        : {}),
    },
  };
}

/** `files` as new ones of their own, for a message that copies another. */
export const copiesOf = (files: MessageFile[]): MessageFile[] =>
  files.map((file) => ({
    ...file,
    attachment: { ...file.attachment, id: snowflake(), url: "", proxy_url: "" },
  }));

const SCHEME = "attachment://";

/** The file an `attachment://` url names, by its stored name or the one it was uploaded under. */
export function fileAt(
  url: string | undefined,
  files: MessageFile[],
): MessageFile | undefined {
  if (!url?.startsWith(SCHEME)) return undefined;
  const name = url.slice(SCHEME.length);
  return files.find(
    (f) => f.attachment.filename === name || f.uploadedAs === name,
  );
}

/** What an embed or a component shows of its file. */
const mediaOf = ({ attachment: file }: MessageFile) => ({
  url: file.url,
  proxy_url: file.proxy_url,
  ...(file.content_type ? { content_type: file.content_type } : {}),
});

/** Every file on a message, and its embeds as they were sent, `attachment://` urls included. */
export interface MessageParts {
  files: MessageFile[];
  embeds: APIEmbed[];
}

/**
 * What a message shows of its `parts`. An embed's `attachment://` url becomes the file's own, and
 * the file leaves `attachments`; it comes back when an edit takes the embed away. A url that names
 * no file is dropped with the picture it was for. SUPPRESS_EMBEDS hides the embeds until it's
 * unset, and a Components V2 message lists no attachments.
 */
export function shownParts(
  { files, embeds }: MessageParts,
  flags: number,
): Pick<APIMessage, "attachments" | "embeds"> {
  const inEmbeds = new Set<MessageFile>();
  const find = (url: string | undefined) => {
    const file = fileAt(url, files);
    if (file) inEmbeds.add(file);
    return file;
  };
  const withFiles = (embed: APIEmbed): APIEmbed => {
    const shown = structuredClone(embed);
    for (const key of ["image", "thumbnail"] as const) {
      if (!shown[key]?.url?.startsWith(SCHEME)) continue;
      const file = find(shown[key].url);
      if (file) Object.assign(shown[key], mediaOf(file));
      else delete shown[key];
    }
    for (const part of [shown.author, shown.footer]) {
      if (!part?.icon_url?.startsWith(SCHEME)) continue;
      const file = find(part.icon_url)?.attachment;
      if (file) part.icon_url = file.url;
      else delete part.icon_url;
      if (file) part.proxy_icon_url = file.proxy_url;
    }
    return shown;
  };
  const shown = embeds.map(withFiles);
  return {
    embeds: flags & MessageFlags.SuppressEmbeds ? [] : shown,
    attachments:
      flags & MessageFlags.IsComponentsV2
        ? []
        : files.filter((f) => !inEmbeds.has(f)).map((f) => f.attachment),
  };
}

type Path = (string | number)[];
type Media = { url?: string };
type Component = {
  type: number;
  file?: Media;
  media?: Media;
  items?: { media?: Media; description?: string; spoiler?: boolean }[];
  spoiler?: boolean;
};

/**
 * The urls Components V2 show media from: a File's `file`, a Media Gallery item's and a Thumbnail's
 * `media` (components/reference#unfurled-media-item), each with its place in the request.
 */
export function mediaIn(
  components: unknown[],
  path: Path = ["components"],
): { url: string; path: Path; type: ComponentType }[] {
  const on = (c: Component, at: Path): ReturnType<typeof mediaIn> => {
    const media: [Media | undefined, Path][] = [
      [c.file, [...at, "file"]],
      [c.media, [...at, "media"]],
      ...(c.items ?? []).map((item, i): [Media | undefined, Path] => [
        item.media,
        [...at, "items", i, "media"],
      ]),
    ];
    return [
      ...media.flatMap(([m, where]) =>
        typeof m?.url === "string"
          ? [{ url: m.url, path: [...where, "url"], type: c.type }]
          : [],
      ),
      ...childrenOf(c).flatMap(({ child, path: inside }) =>
        on(child, [...at, ...inside]),
      ),
    ];
  };
  return (components as Component[]).flatMap((c, i) => on(c, [...path, i]));
}

/** `components` with each `attachment://` url replaced by its file's, as Discord returns them. */
export function componentsWithFiles<T>(
  components: T[],
  files: MessageFile[],
): T[] {
  const show = (media: Media | undefined) => {
    const file = fileAt(media?.url, files);
    if (file)
      Object.assign(media!, mediaOf(file), {
        attachment_id: file.attachment.id,
      });
    return file;
  };
  const walk = (c: Component) => {
    const file = show(c.file);
    if (file)
      Object.assign(c, {
        name: file.attachment.filename,
        size: file.attachment.size,
        spoiler: c.spoiler ?? false,
      });
    show(c.media);
    for (const item of c.items ?? [])
      if (show(item.media))
        Object.assign(item, {
          description: item.description ?? null,
          spoiler: item.spoiler ?? false,
        });
    for (const { child } of childrenOf(c)) walk(child);
  };
  const shown = structuredClone(components);
  (shown as Component[]).forEach(walk);
  return shown;
}
