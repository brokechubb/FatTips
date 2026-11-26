import {
  ChatInputCommandInteraction,
  SlashCommandBuilder,
  EmbedBuilder,
  PermissionFlagsBits,
  InteractionContextType,
} from 'discord.js';
import { prisma } from 'fattips-database';
import { getAirdropWinnings } from '../utils/airdrop-stats';

export const data = new SlashCommandBuilder()
  .setName('stats')
  .setDescription('View your tipping stats')
  .setDefaultMemberPermissions(PermissionFlagsBits.UseApplicationCommands)
  .setContexts([
    InteractionContextType.Guild,
    InteractionContextType.BotDM,
    InteractionContextType.PrivateChannel,
  ]);

export async function execute(interaction: ChatInputCommandInteraction) {
  await interaction.deferReply({ ephemeral: true });

  const targetUser = interaction.user;

  try {
    const user = await prisma.user.findUnique({
      where: { discordId: targetUser.id },
    });

    if (!user) {
      await interaction.editReply({
        content: "You don't have a wallet yet! Use `/wallet create` to get started.",
      });
      return;
    }

    const sentTips = await prisma.transaction.aggregate({
      where: {
        fromId: targetUser.id,
        txType: 'TIP',
        status: 'CONFIRMED',
      },
      _sum: { amountUsd: true },
      _count: { id: true },
    });

    const receivedTips = await prisma.transaction.aggregate({
      where: {
        toId: targetUser.id,
        txType: 'TIP',
        status: 'CONFIRMED',
      },
      _sum: { amountUsd: true },
      _count: { id: true },
    });

    const airdropsCreated = await prisma.airdrop.aggregate({
      where: {
        creatorId: targetUser.id,
        status: 'SETTLED',
      },
      _sum: { amountClaimed: true },
      _count: { id: true },
    });

    const airdropsWon = await getAirdropWinnings(targetUser.id);

    const sentTotal = sentTips._sum.amountUsd ? Number(sentTips._sum.amountUsd).toFixed(2) : '0.00';
    const receivedTotal = receivedTips._sum.amountUsd
      ? Number(receivedTips._sum.amountUsd).toFixed(2)
      : '0.00';
    const airdropTotal = airdropsCreated._sum.amountClaimed
      ? Number(airdropsCreated._sum.amountClaimed).toFixed(2)
      : '0.00';

    const embed = new EmbedBuilder().setTitle('📊 Your Stats').setColor(0x5865f2).setTimestamp();

    embed.addFields(
      {
        name: '💸 Tips Sent',
        value: `**${sentTips._count.id}** tips\n**$${sentTotal}** total`,
        inline: true,
      },
      {
        name: '📥 Tips Received',
        value: `**${receivedTips._count.id}** tips\n**$${receivedTotal}** total`,
        inline: true,
      },
      {
        name: '🎁 Airdrops Created',
        value: `**${airdropsCreated._count.id}** airdrops\n**${airdropTotal}** distributed`,
        inline: true,
      },
      {
        name: '🏆 Airdrops Won',
        value: `**${airdropsWon.claims}** claims${
          airdropsWon.breakdown ? `\n${airdropsWon.breakdown}` : ''
        }`,
        inline: true,
      }
    );

    await interaction.editReply({ embeds: [embed] });
  } catch (error) {
    console.error('Error fetching stats:', error);
    await interaction.editReply({
      content: 'Failed to fetch stats. Please try again later.',
    });
  }
}
