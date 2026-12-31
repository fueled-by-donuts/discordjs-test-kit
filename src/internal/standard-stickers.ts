import {
  StickerType,
  type APISticker,
  type APIStickerItem,
  type APIStickerPack,
} from "discord-api-types/v10";
import packs from "./sticker-packs.json" with { type: "json" };

// Discord's standard stickers, which every bot can send: `GET /sticker-packs` as of 2026-12-31
// (resources/sticker#list-sticker-packs, no authentication). The contract run fails when Discord
// adds one that isn't here. In the file, a sticker is its id, name, format, sort value, description and tags.

type Row = [string, string, number, number, string, string];

/** Discord's sticker packs, as List Sticker Packs answers them. */
export const STICKER_PACKS: readonly APIStickerPack[] = packs.map((pack) => ({
  ...pack,
  stickers: (pack.stickers as Row[]).map(
    ([id, name, format_type, sort_value, description, tags]): APISticker => ({
      id,
      name,
      tags,
      type: StickerType.Standard,
      format_type,
      description,
      asset: "",
      pack_id: pack.id,
      sort_value,
    }),
  ),
}));

/** Every standard sticker by id. */
export const STANDARD_STICKERS: ReadonlyMap<string, APISticker> = new Map(
  STICKER_PACKS.flatMap((pack) => pack.stickers).map((one) => [one.id, one]),
);

/** A standard sticker as a message carries it in `sticker_items`. */
export function standardStickerItem(id: string): APIStickerItem | undefined {
  const sticker = STANDARD_STICKERS.get(id);
  return (
    sticker && {
      id: sticker.id,
      name: sticker.name,
      format_type: sticker.format_type,
    }
  );
}
