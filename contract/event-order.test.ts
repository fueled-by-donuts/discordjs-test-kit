import { writeFileSync } from "node:fs";
import { GatewayIntentBits } from "discord.js";
import { describe, expect, it } from "vitest";
import { measureEventOrder, summarize, type Samples } from "./event-order.js";
import {
  discordTarget,
  mockTarget,
  ADMIN_INVITE_PERMISSIONS,
  ADMIN_INTENTS,
  INVITE_PERMISSIONS,
  INTENTS,
} from "./targets.js";

const TOKEN = process.env.DISCORD_CONTRACT_TOKEN;
const ADMIN_TOKEN = process.env.DISCORD_CONTRACT_ADMIN_TOKEN;
const GUILD = process.env.DISCORD_CONTRACT_GUILD ?? "1572343051337342976";
const times = Number(process.env.EVENT_ORDER ?? 0);
const MEMBERS = [...INTENTS, GatewayIntentBits.GuildMembers];

const keep = (name: string, samples: Samples) => {
  console.log(`=== ${name}\n${summarize(samples)}`);
  writeFileSync(
    new URL(`./report-order-${name}.json`, import.meta.url),
    JSON.stringify(samples),
  );
  expect(Object.keys(samples).length).toBeGreaterThan(5);
};
/** A bot token starts with the bot's id. */
const idIn = (token: string) =>
  Buffer.from(token.split(".")[0]!, "base64").toString();

describe.runIf(times)("event order", () => {
  for (const admin of [false, true]) {
    const who = admin ? "admin" : "bot";
    const intents = admin ? ADMIN_INTENTS : MEMBERS;
    const token = admin ? ADMIN_TOKEN : TOKEN;
    it(`kit, ${who}`, async () => {
      const target = await mockTarget(
        admin ? ADMIN_INVITE_PERMISSIONS : INVITE_PERMISSIONS,
        intents,
      );
      try {
        keep(`kit-${who}`, await measureEventOrder(target, { admin, times }));
      } finally {
        await target.close();
      }
    }, 300_000);
    it.runIf(token)(
      `Discord, ${who}`,
      async () => {
        const target = await discordTarget(token!, GUILD, intents);
        const other = !admin && ADMIN_TOKEN ? idIn(ADMIN_TOKEN) : undefined;
        try {
          keep(
            `discord-${who}`,
            await measureEventOrder(target, { admin, other, times }),
          );
        } finally {
          await target.close();
        }
      },
      1_200_000,
    );
  }
});
