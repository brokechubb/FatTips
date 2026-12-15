import {
  ApplicationIntegrationType,
  ChatInputCommandInteraction,
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { getGuildPrefix } from '../handlers/prefixCommands';
import { buildChannelActiveReport, buildVoiceActiveReport } from '../services/active-users';
import { buildActiveEmbed } from '../utils/active-embed';

export const data = new SlashCommandBuilder()
  .setName('active')
  .setDescription('See who is currently active and eligible for rain')
  .setDefaultMemberPermissions(PermissionFlagsBits.UseApplicationCommands)
  .setIntegrationTypes([ApplicationIntegrationType.GuildInstall])
  .setContexts([InteractionContextType.Guild])
  .addStringOption((option) =>
    option
      .setName('scope')
      .setDescription('Where to look (default: this channel)')
      .setRequired(false)
      .addChoices(
        { name: 'This channel (chat activity)', value: 'channel' },
        { name: 'Voice channels', value: 'voice' }
      )
  );

export async function execute(interaction: ChatInputCommandInteraction) {
  if (!interaction.guild) {
    await interaction.reply({
      content: '❌ Activity is only tracked in servers.',
      ephemeral: true,
    });
    return;
  }

  await interaction.deferReply({ ephemeral: true });

  const scope = interaction.options.getString('scope') ?? 'channel';
  const prefix = await getGuildPrefix(interaction.guild.id);
  const channelName =
    interaction.channel && 'name' in interaction.channel
      ? (interaction.channel.name ?? 'channel')
      : 'channel';

  try {
    const report =
      scope === 'voice'
        ? await buildVoiceActiveReport(interaction.guild, interaction.user.id)
        : await buildChannelActiveReport(
            interaction.guild,
            interaction.channelId,
            channelName,
            interaction.user.id
          );

    await interaction.editReply({
      embeds: [buildActiveEmbed(report, prefix)],
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    console.error('Error building active report:', error);
    await interaction.editReply({
      content: '❌ Failed to check activity. Please try again.',
    });
  }
}
