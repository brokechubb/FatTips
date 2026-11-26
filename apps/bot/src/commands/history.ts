import {
  ChatInputCommandInteraction,
  SlashCommandBuilder,
  EmbedBuilder,
  PermissionFlagsBits,
  InteractionContextType,
} from 'discord.js';
import { prisma } from 'fattips-database';
import { getWalletExplorerUrl, getWalletHistory, renderHistoryEntry } from '../services/history';

export const data = new SlashCommandBuilder()
  .setName('history')
  .setDescription('View your transaction history')
  .setDefaultMemberPermissions(PermissionFlagsBits.UseApplicationCommands)
  .setContexts([
    InteractionContextType.Guild,
    InteractionContextType.BotDM,
    InteractionContextType.PrivateChannel,
  ])
  .addIntegerOption((option) =>
    option.setName('limit').setDescription('Number of transactions to show (default: 5, max: 10)')
  );

export async function execute(interaction: ChatInputCommandInteraction) {
  await interaction.deferReply({ ephemeral: true });

  const limit = Math.max(1, Math.min(interaction.options.getInteger('limit') || 5, 10));

  try {
    const user = await prisma.user.findUnique({
      where: { discordId: interaction.user.id },
    });

    if (!user) {
      await interaction.editReply({
        content: "You don't have a wallet yet! Use `/wallet create` to get started.",
      });
      return;
    }

    const { entries, walletAddress } = await getWalletHistory(
      user.discordId,
      user.walletPubkey,
      limit
    );
    const walletUrl = getWalletExplorerUrl(walletAddress);

    if (entries.length === 0) {
      await interaction.editReply({
        content: `No transactions found.\n🔗 [View wallet on Solscan](${walletUrl})`,
      });
      return;
    }

    const embed = new EmbedBuilder()
      .setTitle('📜 Transaction History')
      .setDescription(
        `${entries.map(renderHistoryEntry).join('\n\n')}\n\n` +
          `🔗 [View all wallet transactions on Solscan](${walletUrl})`
      )
      .setColor(0x00aaff)
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  } catch (error) {
    console.error('Error fetching history:', error);
    await interaction.editReply({
      content: 'Failed to fetch history. Please try again later.',
    });
  }
}
