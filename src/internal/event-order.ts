import type { ServerResponse } from "node:http";

// Captured at import, before a test can fake timers.
const realSetImmediate = globalThis.setImmediate;

/** Turns of the event loop in which the bot reads an answer that was written, and its `await` goes on. */
const TURNS = 6;

/**
 * Whether Discord answers the request before it sends its event. Events come first in the kit, which is what
 * the test guild did always or most often, or half the time for a removed reaction. A bulk delete is the
 * exception: its answer came first in 43 of 43, by 105 to 443 ms (docs/research/testing/event-order.md).
 */
export function eventsComeAfter(method: string, url: string): boolean {
  return (
    method === "POST" &&
    /\/channels\/\d+\/messages\/bulk-delete$/.test(url.replace(/\?.*/, ""))
  );
}

/** Resolves once the bot has had `res` and gone on from it. */
export async function readByBot(res: ServerResponse): Promise<void> {
  if (!res.closed)
    await new Promise<void>((resolve) => res.once("close", resolve));
  for (let turn = 0; turn < TURNS; turn++)
    await new Promise<void>((resolve) => realSetImmediate(resolve));
}
