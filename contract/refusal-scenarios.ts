import type { APIMessage } from "discord-api-types/v10";
import { idOf, text } from "./access-scenarios.js";
import { brief, requester, value, type Observation } from "./scenarios.js";
import type { Target } from "./targets.js";

const ADD_REACTIONS = 1n << 6n;
const SEND_MESSAGES = 1n << 11n;
const READ_MESSAGE_HISTORY = 1n << 16n;
const CHANNEL = /^contract-refusal/;

/**
 * Which of two refusals Discord gives, and what it takes against its docs: messages without their history,
 * channels that hold none, and names that are empty or too long.
 */
export async function runRefusalScenarios(
  target: Target,
): Promise<Record<string, Observation>> {
  const call = requester(target);
  const out: Record<string, Observation> = {};
  const guild = `/guilds/${target.guildId}`;
  const sweep = async () => {
    const channels = (await call("GET", `${guild}/channels`)).body as {
      id: string;
      name: string;
    }[];
    for (const { id, name } of channels)
      if (CHANNEL.test(name)) await call("DELETE", `/channels/${id}`);
  };
  const create = (type: number) =>
    call("POST", `${guild}/channels`, {
      name: `contract-refusal-${Date.now()}`,
      type,
    });
  const make = async (type: number) => `/channels/${idOf(await create(type))}`;
  const deny = (channel: string, denied: bigint) =>
    call("PUT", `${channel}/permissions/${target.botId}`, {
      type: 1,
      allow: "0",
      deny: String(denied),
    });

  await sweep();
  try {
    const channel = await make(0);
    const sent = idOf(await call("POST", `${channel}/messages`, text));
    const message = `${channel}/messages/${sent}`;
    const react = (emoji: string) =>
      call("PUT", `${message}/reactions/${encodeURIComponent(emoji)}/@me`);
    await deny(channel, READ_MESSAGE_HISTORY);
    out.noHistoryGet = await call("GET", message);
    out.noHistoryPins = await call("GET", `${channel}/pins`);
    out.noHistoryArchived = await call(
      "GET",
      `${channel}/threads/archived/public`,
    );
    out.noHistoryReact = await react("👍");
    // This bot can't pin either.
    out.noHistoryPin = await call("PUT", `${channel}/messages/pins/${sent}`);
    out.noHistoryPublish = await call("POST", `${message}/crosspost`);
    await deny(channel, ADD_REACTIONS);
    out.reactWithoutAddReactions = await react("🔥");
    await deny(channel, SEND_MESSAGES);
    out.noSendPublish = await call("POST", `${message}/crosspost`);
    await deny(channel, 0n);

    // Channels that hold no messages.
    const forum = await make(15);
    for (const [name, holder] of [
      ["Category", await make(4)],
      ["Forum", forum],
    ] as const) {
      out[`sendTo${name}`] = await call("POST", `${holder}/messages`, text);
      out[`sendNothingTo${name}`] = await call(
        "POST",
        `${holder}/messages`,
        {},
      );
      await deny(holder, SEND_MESSAGES);
      out[`sendTo${name}WithoutSend`] = await call(
        "POST",
        `${holder}/messages`,
        text,
      );
      if (holder === forum)
        out.forumPostWithoutSend = await call("POST", `${holder}/threads`, {
          name: "contract",
          message: text,
        });
    }

    // Pinning in a voice channel's chat, without Pin Messages.
    const voice = await make(2);
    const said = idOf(await call("POST", `${voice}/messages`, text));
    out.voicePinWithoutPin = await call(
      "PUT",
      `${voice}/messages/pins/${said}`,
    );

    // A thread's name.
    const thread = `/channels/${idOf(
      await call("POST", `${channel}/threads`, { name: "contract", type: 11 }),
    )}`;
    const rename = (name: string) => call("PATCH", thread, { name });
    const renamed = await rename("");
    out.threadRenameEmpty = brief(renamed);
    out.threadRenameEmptyKeeps = value(
      (renamed.body as { name?: string }).name === "contract",
    );
    out.threadRenameEmptyNotices = value(
      ((await call("GET", `${thread}/messages`)).body as APIMessage[]).length,
    );
    out.threadRenameTooLong = await rename("x".repeat(101));
    out.threadRenameBlank = brief(await rename("  "));
    out.threadNameEmpty = await call("POST", `${channel}/threads`, {
      name: "",
      type: 11,
    });

    // Deleting the threads it started, without Manage Threads: what's in them decides.
    const deleted = async (
      name: string,
      { parent = channel, post = false },
      before: (path: string) => Promise<unknown>,
    ) => {
      const path = `/channels/${idOf(
        await call("POST", `${parent}/threads`, {
          name: "contract",
          ...(post ? { message: text } : { type: 11 }),
        }),
      )}`;
      await before(path);
      const { body } = await call("GET", path);
      out[`${name}Count`] = value(
        (body as { message_count: number }).message_count,
      );
      out[name] = brief(await call("DELETE", path));
    };
    const write = (path: string) => call("POST", `${path}/messages`, text);
    await deleted("deleteThreadWrittenIn", {}, write);
    await deleted("deleteThreadEmptied", {}, async (path) => {
      const sentId = idOf(await write(path));
      await call("DELETE", `${path}/messages/${sentId}`);
    });
    await deleted("deleteThreadRenamed", {}, (path) =>
      call("PATCH", path, { name: "contract, renamed" }),
    );
    await deny(forum, 0n);
    await deleted("deletePost", { parent: forum, post: true }, async () => {});

    // Nicknames of 33 characters. This bot can't change one through an id, not even its own.
    const nick = "x".repeat(33);
    const me = `${guild}/members/@me`;
    out.nickTooLong = await call("PATCH", me, { nick });
    out.nickLegacyTooLong = await call("PATCH", `${me}/nick`, { nick });
    out.nickByIdTooLong = await call(
      "PATCH",
      `${guild}/members/${target.botId}`,
      { nick },
    );

    out.createAnnouncementChannel = await create(5);
    const news = out.createAnnouncementChannel;
    if (news.status === 201) {
      const newsPath = `/channels/${idOf(news)}`;
      const posted = idOf(await call("POST", `${newsPath}/messages`, text));
      const publish = () =>
        call("POST", `${newsPath}/messages/${posted}/crosspost`);
      await deny(newsPath, READ_MESSAGE_HISTORY);
      out.newsPublishWithoutHistory = await publish();
      await deny(newsPath, SEND_MESSAGES);
      out.newsPublishWithoutSend = await publish();
    }
  } finally {
    await sweep();
  }
  return out;
}
