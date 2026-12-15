import {
  ChatInputCommandInteraction,
  SlashCommandBuilder,
  EmbedBuilder,
  InteractionContextType,
} from 'discord.js';
import { getGuildPrefix } from '../handlers/prefixCommands';

export const data = new SlashCommandBuilder()
  .setName('help')
  .setDescription('Show available commands and how to use them')
  .setContexts([
    InteractionContextType.Guild,
    InteractionContextType.BotDM,
    InteractionContextType.PrivateChannel,
  ]);

export async function execute(interaction: ChatInputCommandInteraction) {
  // Check if this is a guild or DM context
  const isGuild = !!interaction.guild;
  const prefix = await getGuildPrefix(interaction.guildId);

  const embed = new EmbedBuilder()
    .setTitle('🤖 FatTips Help')
    .setDescription(
      'FatTips is a non-custodial Solana tipping bot. NO transaction fees. You own your keys. The way it should be!\n\n' +
        (isGuild
          ? `**Prefix Commands:** Use \`${prefix}\` prefix (recommended for guilds)\n` +
            `**Slash Commands:** Also available with \`/\` prefix\n\n` +
            `💡 **Pro Tip:** Reply to any message with \`${prefix}tip $5\` to tip the author!`
          : '**Commands:** Use `/` slash commands or direct messages without prefix')
    )
    .setColor(0x00aaff);

  if (isGuild) {
    // Guild install - show prefix commands as primary
    embed.addFields(
      {
        name: '💰 Balance & Wallet',
        value:
          `\`${prefix}balance\` (also \`${prefix}bal\`) - Redirects to the private \`/balance\`.\n` +
          `\`${prefix}deposit\` - Deposit address with QR code.\n` +
          `\`${prefix}wallet create\` - Create a wallet (key sent by DM).\n` +
          `\`${prefix}wallet export-key\` - Reveal your private key (DM only).\n` +
          `*Slash:* \`/balance\` • \`/deposit\` • \`/wallet action:create|export|export-key|clear-dms\`\n` +
          'ℹ️ *`/wallet action:export` sends your BIP39 recovery phrase. A ~0.00065 SOL reserve keeps the wallet active.*',
      },
      {
        name: '💸 Tipping & Sending',
        value:
          `\`${prefix}tip @user $5\` - Tip $5 USD in SOL.\n` +
          `\`${prefix}tip @user 1 USDC\` - Tip 1 USDC directly.\n` +
          `\`${prefix}tip @user all\` - Tip your spendable balance.\n` +
          `\`${prefix}tip @user1 @user2 $10\` - Split $10 across users.\n` +
          `\`${prefix}tip $5\` (as a reply) - Tip the message author.\n` +
          '*Slash:* `/tip recipients:… amount:… mode:split|each`\n' +
          '*If a recipient has no wallet, one is created automatically!*',
      },
      {
        name: '📤 Send, Withdraw & Swap',
        value:
          `\`${prefix}send <address> $10\` - Send to an external Solana wallet.\n` +
          `\`${prefix}withdraw <address> all\` - Withdraw everything (minus reserve).\n` +
          `\`${prefix}swap 1 SOL USDC\` - Swap tokens (supports \`$50\` amounts too).\n` +
          `*Slash:* \`/send\` • \`/withdraw\` • \`/swap\`\n` +
          'ℹ️ *Omit `address` or `amount` on `/send` to get a form.*',
      },
      {
        name: '🌧️ Community',
        value:
          `\`/active\` - Who is rain-eligible right now (private, slash only).\n` +
          `\`${prefix}rain $5 for 3 people\` - Rain on active chatters (last 22 min).\n` +
          `\`${prefix}rain @role $5 for 3\` - Rain on role members.\n` +
          `\`${prefix}rain vc $5 for 3\` - Rain on your voice channel.\n` +
          `\`${prefix}vctip $10 [count]\` - Tip everyone in your voice channel.\n` +
          `\`${prefix}airdrop $20 10m [winners]\` - SOL-only pot, min $1.\n` +
          '*Slash:* `/rain amount:$10 count:5 role:@Role voice:true mode:each` • `/vctip` • `/airdrop`\n' +
          'ℹ️ *Rain cap: 25 winners. "gg" and emoji-only messages do not count as activity.*',
      },
      {
        name: '📊 History & Stats',
        value:
          `\`${prefix}history\` - Your last 3 transactions.\n` +
          `\`${prefix}stats\` - Your tipping stats (sent, received, airdrops).\n` +
          `\`${prefix}lb [airdrops|rain|guild] [limit]\` - Server leaderboards.\n` +
          `*Slash:* \`/history limit:5\` • \`/stats\` • \`/leaderboard type:… limit:…\``,
      },
      {
        name: '⚙️ Server Settings (Admin)',
        value:
          `\`${prefix}setprefix <new>\` - Change the prefix (max 10 chars).\n` +
          `\`${prefix}setrole <airdrop|rain> @Role\` - Gate a feature (\`clear\` removes it).\n` +
          `\`${prefix}toggle <airdrop|rain> [on|off]\` - Enable/disable a feature.\n` +
          `*Slash:* \`/config role\` • \`/config toggle\` • \`/config view\`\n` +
          'ℹ️ *Gates restrict creating **and** receiving. Voice tips are never gated.*',
      },
      {
        name: '🆘 Support',
        value: 'Need help? Join **CTRL-ALT-DEGEN** on Discord: https://discord.gg/9wArQgz6cB',
      }
    );
  } else {
    // DM or private channel - show slash commands
    embed.addFields(
      {
        name: '💰 Balance & Wallet',
        value:
          '`/balance` - SOL/USDC/USDT balance + public address.\n' +
          '`/deposit` - Deposit address with QR code.\n' +
          '`/wallet action:create` - Create a new wallet (key sent by DM).\n' +
          '`/wallet action:export` - Export BIP39 recovery phrase (DM).\n' +
          '`/wallet action:export-key` - Reveal your private key (DM only).\n' +
          '`/wallet action:clear-dms` - Delete bot messages from your DMs.',
      },
      {
        name: '💸 Tipping & Sending',
        value:
          '`/tip recipients:@user amount:$5` - Tip $5 USD in SOL.\n' +
          '`/tip recipients:@user amount:1 token:USDC` - Tip 1 USDC directly.\n' +
          '`/tip recipients:@a @b amount:$10 mode:split|each` - Split or per-user.\n' +
          '`/tip recipients:@user amount:all` - Tip your spendable balance.\n' +
          '*If a recipient has no wallet, one is created automatically!*',
      },
      {
        name: '📤 Send, Withdraw & Swap',
        value:
          '`/send address:<address> amount:$10 token:USDC` - Send to an external wallet.\n' +
          '`/withdraw address:<address> amount:all` - Withdraw everything (minus reserve).\n' +
          '`/swap amount:1 from:SOL to:USDC` - Swap tokens (also `$50` amounts).\n' +
          'ℹ️ *Omit `address` or `amount` on `/send` to get a form. A ~0.00065 SOL reserve keeps the wallet active.*',
      },
      {
        name: '📜 History & Stats',
        value:
          '`/history limit:5` - Your transactions (default 5, max 10).\n' +
          '`/stats` - Your tipping stats (sent, received, airdrops).',
      },
      {
        name: '🆘 Support',
        value: 'Need help? Join **CTRL-ALT-DEGEN** on Discord: https://discord.gg/9wArQgz6cB',
      }
    );
  }

  embed.setFooter({
    text: 'Not your keys, not your coins (but here, they ARE your keys!) • Support: discord.gg/9wArQgz6cB',
  });

  await interaction.reply({ embeds: [embed], ephemeral: true });
}
