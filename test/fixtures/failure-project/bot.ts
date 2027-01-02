import {
  Client,
  Events,
  GatewayIntentBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type ClientOptions,
  type GuildMember,
  type Message,
  type TextChannel,
} from "discord.js";

const command = (name: string) =>
  new SlashCommandBuilder().setName(name).setDescription(`The /${name}`);
const target = (name: string) =>
  command(name).addUserOption((o) =>
    o.setName("member").setDescription("who").setRequired(true),
  );

export const commands = [
  target("ban"),
  target("kick"),
  ...["rules", "notice", "ticket", "setup", "panel", "pins", "topic"].map(
    command,
  ),
].map((one) => one.toJSON());

export function createBot(clientOptions: Partial<ClientOptions>) {
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    ...clientOptions,
  });
  let panel: Message | undefined;

  const handlers: Record<
    string,
    (interaction: ChatInputCommandInteraction) => Promise<unknown>
  > = {
    /** Says what went wrong. */
    async ban(interaction) {
      const member = interaction.options.getMember("member") as GuildMember;
      try {
        await member.ban();
      } catch {
        return interaction.reply("I couldn't ban them, try again.");
      }
      return interaction.reply("Banned.");
    },
    /** Logs it and says nothing. */
    async kick(interaction) {
      const member = interaction.options.getMember("member") as GuildMember;
      try {
        await member.kick();
        await interaction.reply("Kicked.");
      } catch (error) {
        console.error(error);
      }
    },
    /** Doesn't wait for the message, so nothing catches its error. */
    async rules(interaction) {
      void (interaction.channel as TextChannel).send("Be kind");
      await interaction.reply("Posted.");
    },
    /** The same mistake as /rules, which raises an error that looks the same. */
    async notice(interaction) {
      void (interaction.channel as TextChannel).send("Read the rules");
      await interaction.reply("Posted.");
    },
    /** When its answer fails, there's nothing left to answer with. */
    async ticket(interaction) {
      await interaction.deferReply();
      await interaction.editReply("Your ticket is open.");
    },
    /** Says so when it fails, and /panel then has no message to edit. */
    async setup(interaction) {
      const channel = interaction.channel as TextChannel;
      panel = await channel.send("Panel").catch(() => undefined);
      await interaction.reply(panel ? "Done." : "I couldn't post the panel.");
    },
    async panel(interaction) {
      await interaction.reply(`The panel says ${panel!.content}`);
    },
    /** Edits an answer it never sent. */
    async pins(interaction) {
      try {
        await (interaction.channel as TextChannel).messages.fetchPins();
        await interaction.reply("No pins.");
      } catch {
        await interaction.editReply("I couldn't read the pins.");
      }
    },
    /** Tries again by itself. */
    async topic(interaction) {
      const channel = interaction.channel as TextChannel;
      await channel.setTopic("News").catch(() => channel.setTopic("News"));
      await interaction.reply("Changed.");
    },
  };
  client.on(Events.InteractionCreate, async (interaction) => {
    if (interaction.isChatInputCommand())
      await handlers[interaction.commandName]!(interaction).catch((error) =>
        console.error((error as Error).stack),
      );
  });
  client.on(Events.MessageCreate, async (message) => {
    if (message.content === "!react") await message.react("👍");
  });
  return client;
}
