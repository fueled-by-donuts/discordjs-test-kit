import {
  Client,
  Events,
  GatewayIntentBits,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ClientOptions,
} from "discord.js";

const target = (name: string) =>
  new SlashCommandBuilder()
    .setName(name)
    .setDescription(`${name} a member`)
    .addUserOption((o) =>
      o.setName("member").setDescription("who").setRequired(true),
    );

export const commands = [
  target("ban"),
  target("kick"),
  new SlashCommandBuilder().setName("rules").setDescription("Post the rules"),
].map((command) => command.toJSON());

/** Says what it lacks for /ban, stays silent for /kick, and crashes after /rules. */
export function createBot(clientOptions: Partial<ClientOptions>) {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    shards: "auto",
    ...clientOptions,
  });
  client.on(Events.Error, () => {});
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand() || !interaction.inCachedGuild())
      return;
    if (interaction.commandName === "rules") {
      await interaction.reply("Here they are:");
      await interaction.channel!.send({ embeds: [{ title: "Be kind" }] });
      return;
    }
    const member = interaction.options.getMember("member")!;
    if (interaction.commandName === "ban") {
      if (!interaction.appPermissions.has(PermissionFlagsBits.BanMembers)) {
        await interaction.reply("I need Ban Members.");
        return;
      }
      await member.ban();
      await interaction.reply("Banned.");
      return;
    }
    try {
      await member.kick();
      await interaction.reply("Kicked.");
    } catch (error) {
      console.error(error);
    }
  });
  return client;
}
