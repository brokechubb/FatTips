import {
  ChatInputCommandInteraction,
  SlashCommandBuilder,
  PermissionFlagsBits,
  EmbedBuilder,
  InteractionContextType,
  ApplicationIntegrationType,
  ButtonBuilder,
  ButtonStyle,
  ActionRowBuilder,
  ComponentType,
} from 'discord.js';
import { prisma } from 'fattips-database';
import {
  MIN_RENT_EXEMPTION,
  RAIN_ACTIVITY_WINDOW_MINUTES,
  TOKEN_ACCOUNT_RENT_EXEMPTION as ATA_RENT_EXEMPTION,
} from 'fattips-shared';
import { logTransaction } from '../utils/logger';
import {
  PriceService,
  TOKEN_MINTS,
  ConversionResult,
  TransactionService,
  WalletService,
  BalanceService,
} from 'fattips-solana';
import { activityService } from '../services/activity';
import { Connection, PublicKey } from '@solana/web3.js';
import { getAssociatedTokenAddress, getAccount } from '@solana/spl-token';
import { networkMonitor } from '../index';
import { canCreateFeature, getRequiredRole } from '../services/guild-gate';
import { fetchMembersByIds } from '../utils/member-fetch';
import { pickWeightedRandom } from '../utils/weighted-random';

// Rent reserves come from fattips-shared, which tracks SIMD-0437.
const MIN_SOL_FOR_GAS = 0.001;

const priceService = new PriceService(process.env.JUPITER_API_URL, process.env.JUPITER_API_KEY);
const transactionService = new TransactionService(process.env.SOLANA_RPC_URL!);
const walletService = new WalletService(process.env.MASTER_ENCRYPTION_KEY!);
const balanceService = new BalanceService(process.env.SOLANA_RPC_URL!);
const solanaConnection = new Connection(process.env.SOLANA_RPC_URL!);

export const data = new SlashCommandBuilder()
  .setName('rain')
  .setDescription('Randomly distribute tokens to active users in this channel or members of a role')
  .setDefaultMemberPermissions(PermissionFlagsBits.UseApplicationCommands)
  .setIntegrationTypes([ApplicationIntegrationType.GuildInstall]) // Only visible when bot is guild-installed
  .setContexts([InteractionContextType.Guild]) // Only usable in guild channels
  .addStringOption((option) =>
    option
      .setName('amount')
      .setDescription(
        'Amount to rain (e.g., $10, 1 SOL). Total in split mode, per-user in each mode'
      )
      .setRequired(true)
  )
  .addIntegerOption((option) =>
    option
      .setName('count')
      .setDescription('Number of lucky users to pick (default: 5 for channel, all for role)')
      .setMinValue(1)
      .setMaxValue(25)
      .setRequired(false)
  )
  .addRoleOption((option) =>
    option
      .setName('role')
      .setDescription('Rain on members of a specific role instead of active chatters')
      .setRequired(false)
  )
  .addBooleanOption((option) =>
    option
      .setName('voice')
      .setDescription('Rain on members of your current voice channel instead of active chatters')
      .setRequired(false)
  )
  .addStringOption((option) =>
    option
      .setName('mode')
      .setDescription('How to split the amount (default: split)')
      .setRequired(false)
      .addChoices(
        { name: 'Split (Total amount divided)', value: 'split' },
        { name: 'Each (Amount per user)', value: 'each' }
      )
  )
  .addStringOption((option) =>
    option
      .setName('token')
      .setDescription('Token to rain (default: SOL)')
      .setRequired(false)
      .addChoices(
        { name: 'SOL', value: 'SOL' },
        { name: 'USDC', value: 'USDC' },
        { name: 'USDT', value: 'USDT' }
      )
  );

export async function execute(interaction: ChatInputCommandInteraction) {
  // Must be in a guild
  if (!interaction.guild) {
    await interaction.reply({ content: '❌ Rain can only be used in a server.', ephemeral: true });
    return;
  }

  const botIsMember = interaction.guild.members.me !== null;

  const amountStr = interaction.options.getString('amount', true);
  const role = interaction.options.getRole('role');
  const tokenPreference = interaction.options.getString('token') || 'SOL';
  const mode = interaction.options.getString('mode') || 'split';

  if (!botIsMember) {
    await interaction.reply({
      content:
        '❌ **Rain requires the bot to be added to this server.**\n\n' +
        'The rain command tracks active users and role members, which only works when the bot is a server member.\n\n' +
        '**Options:**\n' +
        '• Ask a server admin to add FatTips to the server\n' +
        '• Use `/tip @users` to tip specific people instead',
      ephemeral: true,
    });
    return;
  }

  // Per-guild role gating — only configured role may create rain
  const gate = await canCreateFeature(interaction.member, 'rain');
  if (!gate.allowed) {
    await interaction.reply({
      content: gate.reason ?? '❌ You cannot create rain here.',
      ephemeral: true,
    });
    return;
  }

  await interaction.deferReply();

  // Warn if network is degraded/congested
  const networkWarning = networkMonitor.getWarningText();
  if (networkWarning)
    await interaction.followUp({ content: networkWarning, ephemeral: true }).catch(() => {});

  try {
    let winners: string[];
    let roleName: string | null = null;
    let totalRoleMembers: number | null = null;
    let voiceChannelName: string | null = null;
    let totalVoiceMembers: number | null = null;

    const userCount = interaction.options.getInteger('count');
    const voiceOption = interaction.options.getBoolean('voice') ?? false;

    if (role && voiceOption) {
      await interaction.editReply({
        content: '❌ Cannot combine `role` and `voice`. Pick one target.',
      });
      return;
    }

    if (role) {
      // --- Role-based rain ---
      if (role.id === interaction.guild.id) {
        await interaction.editReply({ content: '❌ Cannot rain on the @everyone role.' });
        return;
      }

      let members;
      try {
        members = await interaction.guild.members.fetch();
      } catch {
        await interaction.editReply({
          content: '❌ Failed to fetch guild members. Please try again.',
        });
        return;
      }

      const roleMembers = members.filter(
        (m) => m.roles.cache.has(role.id) && m.id !== interaction.user.id && !m.user.bot
      );

      // Per-guild role gating: only members with the rain gate role may receive rain
      const rainRoleId = await getRequiredRole(interaction.guildId!, 'rain');
      const eligibleRoleMembers = rainRoleId
        ? roleMembers.filter((m) => m.roles.cache.has(rainRoleId))
        : roleMembers;

      if (eligibleRoleMembers.size === 0) {
        await interaction.editReply({
          content: rainRoleId
            ? `❌ No eligible members in <@&${role.id}> also have <@&${rainRoleId}> (excluding you and bots).`
            : `❌ No eligible members found in <@&${role.id}> (excluding you and bots).`,
        });
        return;
      }

      roleName = role.name;
      totalRoleMembers = eligibleRoleMembers.size;

      const count = userCount ?? Math.min(eligibleRoleMembers.size, 25);
      const memberIds = [...eligibleRoleMembers.keys()];
      const shuffled = memberIds.sort(() => 0.5 - Math.random());
      winners = shuffled.slice(0, Math.min(count, memberIds.length));
    } else if (voiceOption) {
      // --- Voice channel-based rain ---
      const senderMember = await interaction.guild.members.fetch(interaction.user.id);
      const voiceChannelId = senderMember.voice.channelId;

      if (!voiceChannelId) {
        await interaction.editReply({
          content: '❌ You must be connected to a voice channel to use voice rain!',
        });
        return;
      }

      const voiceChannel = interaction.guild.channels.cache.get(voiceChannelId);
      if (!voiceChannel || !voiceChannel.isVoiceBased()) {
        await interaction.editReply({
          content: '❌ Could not find your voice channel. Please try again.',
        });
        return;
      }
      voiceChannelName = voiceChannel.name;

      // Collect all human members in the voice channel (excluding sender)
      const voiceStates = interaction.guild.voiceStates.cache;
      let candidates: string[] = [];
      for (const [stateUserId, state] of voiceStates) {
        if (state.channelId !== voiceChannelId) continue;
        if (stateUserId === interaction.user.id) continue;
        const member =
          interaction.guild.members.cache.get(stateUserId) ??
          (await interaction.guild.members.fetch(stateUserId).catch(() => null));
        if (!member || member.user.bot) continue;
        candidates.push(stateUserId);
      }

      // Per-guild role gating: only members with the rain role may receive rain
      const rainRoleId = await getRequiredRole(interaction.guildId!, 'rain');
      if (rainRoleId) {
        candidates = candidates.filter((id) => {
          const m = interaction.guild!.members.cache.get(id);
          if (!m) return false;
          return m.roles.cache.has(rainRoleId);
        });
      }

      if (candidates.length === 0) {
        await interaction.editReply({
          content: rainRoleId
            ? `❌ No eligible members with <@&${rainRoleId}> in **${voiceChannelName}** (excluding you and bots).`
            : `❌ No one else is in **${voiceChannelName}** to rain on! (excluding you and bots)`,
        });
        return;
      }
      totalVoiceMembers = candidates.length;

      // Pick Winners (random selection, capped at 25)
      const count = userCount ?? Math.min(candidates.length, 25);
      const shuffled = candidates.sort(() => 0.5 - Math.random());
      winners = shuffled.slice(0, Math.min(count, candidates.length));
    } else {
      // --- Channel-based rain ---
      // 1. Get active chatters with their qualifying message counts
      const activeChatters = await activityService.getActiveChatters(
        interaction.channelId,
        RAIN_ACTIVITY_WINDOW_MINUTES
      );

      // Filter out sender (bots are filtered before activity is recorded)
      let candidates = activeChatters.filter((chatter) => chatter.userId !== interaction.user.id);

      // Per-guild role gating: only members with the rain role may receive rain
      const rainRoleId = await getRequiredRole(interaction.guildId!, 'rain');
      if (rainRoleId) {
        // Fetch member objects to check role membership
        const memberFetch = await fetchMembersByIds(
          interaction.guild,
          candidates.map((chatter) => chatter.userId)
        );
        candidates = candidates.filter((chatter) => {
          const m = memberFetch?.get(chatter.userId);
          if (!m) return false;
          return m.roles.cache.has(rainRoleId);
        });
      }

      if (candidates.length === 0) {
        await interaction.editReply({
          content: rainRoleId
            ? `❌ No active users with <@&${rainRoleId}> found to rain on! 🏜️`
            : '❌ No active users found to rain on! The channel is dry. 🏜️',
        });
        return;
      }

      // Pick winners — more qualifying messages means better odds
      const count = userCount || 5;
      winners = pickWeightedRandom(
        candidates.map((chatter) => ({ item: chatter.userId, weight: chatter.messageCount })),
        count
      );
    }

    // 2. Sender Wallet Check
    const sender = await prisma.user.findUnique({
      where: { discordId: interaction.user.id },
    });

    if (!sender) {
      await interaction.editReply({
        content: `${interaction.user} ❌ You don't have a wallet yet! Use \`/wallet create\` to create one.`,
      });
      return;
    }

    // 3. Prepare Recipient Wallets
    const recipientWallets = [];
    const newWallets: { id: string; key: string }[] = [];

    for (const recipientId of winners) {
      let recipient = await prisma.user.findUnique({
        where: { discordId: recipientId },
      });

      if (!recipient) {
        // Auto-create wallet
        try {
          const wallet = await walletService.createEncryptedWallet();
          recipient = await prisma.user.create({
            data: {
              discordId: recipientId,
              walletPubkey: wallet.publicKey,
              encryptedPrivkey: wallet.encryptedPrivateKey,
              keySalt: wallet.keySalt,
              encryptedMnemonic: wallet.encryptedMnemonic,
              mnemonicSalt: wallet.mnemonicSalt,
              seedDelivered: false,
            },
          });
          newWallets.push({ id: recipientId, key: wallet.privateKeyBase58 });
        } catch (error) {
          console.error(`Error creating wallet for ${recipientId}:`, error);
          await interaction.editReply({
            content: '❌ Failed to create a wallet for one of the recipients. Please try again.',
          });
          return;
        }
      }
      recipientWallets.push(recipient);
    }

    if (recipientWallets.length === 0) {
      await interaction.editReply({ content: '❌ Failed to prepare recipient wallets.' });
      return;
    }

    // 4. Parse Amount & Calculate Split
    const parsedAmount = parseAmountInput(amountStr);
    if (!parsedAmount.valid) {
      await interaction.editReply({ content: `❌ ${parsedAmount.error}` });
      return;
    }

    let totalAmountToken: number;
    let amountPerUser: number;
    let usdValuePerUser: number;

    const tokenMap: Record<string, { symbol: string; mint: string }> = {
      SOL: { symbol: 'SOL', mint: TOKEN_MINTS.SOL },
      USDC: { symbol: 'USDC', mint: TOKEN_MINTS.USDC },
      USDT: { symbol: 'USDT', mint: TOKEN_MINTS.USDT },
    };

    let preferredToken = parsedAmount.token ? parsedAmount.token.toUpperCase() : null;

    if (parsedAmount.type === 'max' && !preferredToken) {
      const balances = await balanceService.getBalances(sender.walletPubkey);

      if (balances.sol > MIN_SOL_FOR_GAS + MIN_RENT_EXEMPTION) {
        preferredToken = 'SOL';
      } else if (balances.usdc > 0) {
        preferredToken = 'USDC';
      } else if (balances.usdt > 0) {
        preferredToken = 'USDT';
      } else {
        preferredToken = 'SOL';
      }
    }

    if (parsedAmount.type === 'usd' && parsedAmount.token) preferredToken = parsedAmount.token;
    if (!preferredToken) preferredToken = tokenPreference;

    const selectedToken = tokenMap[preferredToken] || tokenMap['SOL'];
    const tokenSymbol = selectedToken.symbol;
    const tokenMint = selectedToken.mint;

    if (parsedAmount.type === 'max') {
      if (mode === 'each') {
        await interaction.editReply({
          content: '❌ Max amount cannot be used with Each mode. Specify a fixed amount instead.',
        });
        return;
      }

      const balances = await balanceService.getBalances(sender.walletPubkey);

      if (tokenSymbol === 'SOL') {
        totalAmountToken = Math.max(0, balances.sol - MIN_SOL_FOR_GAS - MIN_RENT_EXEMPTION);
      } else if (tokenSymbol === 'USDC') {
        totalAmountToken = balances.usdc;
      } else {
        totalAmountToken = balances.usdt;
      }

      if (totalAmountToken <= 0) {
        await interaction.editReply({ content: `${interaction.user} ❌ Insufficient balance!` });
        return;
      }
      amountPerUser = totalAmountToken / recipientWallets.length;

      try {
        const price = await priceService.getTokenPrice(tokenMint);
        usdValuePerUser = price ? amountPerUser * price.price : 0;
      } catch {
        usdValuePerUser = 0;
      }
    } else if (parsedAmount.type === 'usd') {
      let conversion: ConversionResult | null = null;
      try {
        conversion = await priceService.convertUsdToToken(
          parsedAmount.value,
          tokenMint,
          tokenSymbol
        );
      } catch {
        conversion = null;
      }

      if (!conversion) {
        await interaction.editReply({ content: '❌ Price service unavailable.' });
        return;
      }

      if (mode === 'each') {
        amountPerUser = conversion.amountToken;
        totalAmountToken = amountPerUser * recipientWallets.length;
        usdValuePerUser = parsedAmount.value;
      } else {
        totalAmountToken = conversion.amountToken;
        amountPerUser = totalAmountToken / recipientWallets.length;
        usdValuePerUser = parsedAmount.value / recipientWallets.length;
      }
    } else {
      // Direct Token Amount
      if (mode === 'each') {
        amountPerUser = parsedAmount.value;
        totalAmountToken = parsedAmount.value * recipientWallets.length;
      } else {
        totalAmountToken = parsedAmount.value;
        amountPerUser = totalAmountToken / recipientWallets.length;
      }
      try {
        const price = await priceService.getTokenPrice(tokenMint);
        usdValuePerUser = price ? amountPerUser * price.price : 0;
      } catch {
        usdValuePerUser = 0;
      }
    }

    if (amountPerUser <= 0) {
      await interaction.editReply({ content: '❌ Amount too small to split!' });
      return;
    }

    // Minimum per-recipient amount check
    const MIN_PER_RECIPIENT = tokenSymbol === 'SOL' ? 0.0001 : 0.01;
    if (amountPerUser < MIN_PER_RECIPIENT) {
      await interaction.editReply({
        content:
          `❌ Per-recipient amount too small!\n` +
          `**Each user would get:** ${formatTokenAmount(amountPerUser)} ${tokenSymbol}\n` +
          `**Minimum:** ${MIN_PER_RECIPIENT} ${tokenSymbol} per person\n\n` +
          `Try a larger amount or fewer recipients.`,
      });
      return;
    }

    // 5. Check Balance
    const balances = await balanceService.getBalances(sender.walletPubkey);
    const feeBuffer = MIN_SOL_FOR_GAS;
    const rentReserve = MIN_RENT_EXEMPTION;
    let isAdjusted = false;

    if (tokenSymbol === 'SOL') {
      // TransactionService tops up dust shares sent to never-funded wallets to the
      // rent-exempt minimum, so reserve one exemption per new recipient.
      let newRecipients = 0;
      try {
        newRecipients = await transactionService.countUnfundedAccounts(
          recipientWallets.map((r) => r.walletPubkey)
        );
      } catch (error) {
        console.error('Failed to count unfunded rain recipients:', error);
      }
      const recipientRentReserve = newRecipients * MIN_RENT_EXEMPTION;

      const requiredSol = totalAmountToken + feeBuffer + rentReserve + recipientRentReserve;
      if (balances.sol < requiredSol) {
        const maxPossible = Math.max(
          0,
          balances.sol - feeBuffer - rentReserve - recipientRentReserve
        );

        if (maxPossible > 0 && maxPossible < totalAmountToken) {
          // Show confirmation with adjusted amount
          const adjustedPerUser = maxPossible / recipientWallets.length;
          try {
            const price = await priceService.getTokenPrice(tokenMint);
            usdValuePerUser = price ? adjustedPerUser * price.price : 0;
          } catch {
            usdValuePerUser = 0;
          }

          const confirmBtn = new ButtonBuilder()
            .setCustomId('confirm_adjusted')
            .setLabel(`Send ${formatTokenAmount(maxPossible)} SOL Instead`)
            .setStyle(ButtonStyle.Success);
          const cancelBtn = new ButtonBuilder()
            .setCustomId('cancel_adjusted')
            .setLabel('Cancel')
            .setStyle(ButtonStyle.Secondary);
          const row = new ActionRowBuilder<ButtonBuilder>().addComponents(confirmBtn, cancelBtn);

          const reply = await interaction.editReply({
            content:
              `⚠️ Insufficient balance for requested amount.\n\n` +
              `**Requested:** ${formatTokenAmount(totalAmountToken)} ${tokenSymbol}\n` +
              `**Available:** ${formatTokenAmount(maxPossible)} ${tokenSymbol} (after fees)\n` +
              `**Each user gets:** ${formatTokenAmount(adjustedPerUser)} ${tokenSymbol}\n\n` +
              `Send the adjusted amount instead?`,
            components: [row],
          });

          const collector = reply.createMessageComponentCollector({
            componentType: ComponentType.Button,
            time: 60000,
          });

          const confirmed = await new Promise<boolean>((resolve) => {
            collector.on('collect', async (i) => {
              if (i.user.id !== interaction.user.id) {
                await i.reply({ content: 'Not your rain!', ephemeral: true });
                return;
              }
              if (i.customId === 'cancel_adjusted') {
                await i.update({ content: '❌ Rain cancelled.', components: [] });
                collector.stop();
                resolve(false);
                return;
              }
              await i.update({ content: '⏳ Sending rain...', components: [] });
              collector.stop();
              resolve(true);
            });
            collector.on('end', (_collected, reason) => {
              if (reason === 'time') {
                interaction
                  .editReply({ content: '❌ Rain timed out.', components: [] })
                  .catch(() => {});
                resolve(false);
              }
            });
          });

          if (!confirmed) return;

          totalAmountToken = maxPossible;
          amountPerUser = adjustedPerUser;
          isAdjusted = true;
        } else {
          await interaction.editReply({
            content:
              `${interaction.user} ❌ Insufficient funds!\n` +
              `**Required:** ${requiredSol.toFixed(5)} SOL (incl. rent exemption)\n` +
              (newRecipients > 0
                ? `• ${recipientRentReserve.toFixed(5)} SOL for ${newRecipients} new wallet${newRecipients > 1 ? 's' : ''} (rent exemption)\n`
                : '') +
              `**Available:** ${balances.sol.toFixed(5)} SOL`,
          });
          return;
        }
      }
    } else {
      const currentBal = tokenSymbol === 'USDC' ? balances.usdc : balances.usdt;
      if (currentBal < totalAmountToken) {
        await interaction.editReply({
          content: `${interaction.user} ❌ Insufficient funds!\n**Required:** ${totalAmountToken} ${tokenSymbol}\n**Available:** ${currentBal} ${tokenSymbol}`,
        });
        return;
      }

      // Check SOL balance for gas fees (required for all transaction types)
      // For SPL tokens, also check if recipients need ATA creation
      if (tokenSymbol !== 'SOL') {
        // Check up to 10 recipients to see if they need ATA creation
        const checkCount = Math.min(recipientWallets.length, 10);
        let newAtaCount = 0;
        for (let i = 0; i < checkCount; i++) {
          try {
            const mintPubkey = new PublicKey(tokenMint);
            const recipientAta = await getAssociatedTokenAddress(
              mintPubkey,
              new PublicKey(recipientWallets[i].walletPubkey)
            );
            await getAccount(solanaConnection, recipientAta);
          } catch {
            newAtaCount++;
          }
        }
        const estimatedNewAtas =
          newAtaCount > 0 ? Math.ceil(newAtaCount * (recipientWallets.length / checkCount)) : 0;
        const ataRentRequired = estimatedNewAtas * ATA_RENT_EXEMPTION;

        const totalSolNeeded = MIN_SOL_FOR_GAS + ataRentRequired;
        if (balances.sol < totalSolNeeded) {
          const rentInfo =
            estimatedNewAtas > 0
              ? `\n• +${estimatedNewAtas} new wallet${estimatedNewAtas > 1 ? 's' : ''} need ${ATA_RENT_EXEMPTION} SOL each for token accounts`
              : '';
          await interaction.editReply({
            content:
              `${interaction.user} ❌ Insufficient SOL for gas & rent!\n` +
              `**Required:** ${totalSolNeeded.toFixed(5)} SOL\n` +
              `• ${MIN_SOL_FOR_GAS} SOL for transaction fees\n` +
              `• ${ataRentRequired.toFixed(5)} SOL for new wallet${estimatedNewAtas > 1 ? 's' : ''} (rent exemption)${rentInfo}\n` +
              `**Available:** ${balances.sol.toFixed(5)} SOL\n\n` +
              `Deposit SOL to your wallet to cover fees.`,
          });
          return;
        }
      } else if (balances.sol < MIN_SOL_FOR_GAS) {
        await interaction.editReply({
          content:
            `${interaction.user} ❌ Insufficient SOL for gas fees!\n` +
            `**Required:** ${MIN_SOL_FOR_GAS} SOL for transaction fees\n` +
            `**Available:** ${balances.sol.toFixed(6)} SOL\n\n` +
            `Deposit SOL to your wallet to pay for transaction fees.`,
        });
        return;
      }
    }

    // 6. Execute Batch Transfer
    const senderKeypair = await walletService.getKeypair(sender.encryptedPrivkey, sender.keySalt);
    const transfers = recipientWallets.map((r) => ({
      recipient: r.walletPubkey,
      amount: amountPerUser,
    }));

    let signature: string;
    try {
      signature = await transactionService.batchTransfer(senderKeypair, transfers, tokenMint);
    } catch (error: any) {
      console.error('Rain Transaction failed:', error);
      await interaction.editReply({
        content: `❌ Transaction failed: ${error.message || 'Unknown error'}`,
        components: [],
      });
      return;
    }

    // 7. Log & Respond
    // For batch transactions, append an index to the signature to satisfy the unique constraint
    // The real Solana signature can be extracted by splitting on ':'
    const logEntries = recipientWallets.map((recipient, i) => ({
      recipient,
      batchSignature: recipientWallets.length > 1 ? `${signature}:${i}` : signature,
    }));
    await prisma.$transaction(
      logEntries.map(({ recipient, batchSignature }) =>
        prisma.transaction.create({
          data: {
            signature: batchSignature,
            fromId: sender.discordId,
            toId: recipient.discordId,
            amountUsd: usdValuePerUser,
            amountToken: amountPerUser,
            tokenMint,
            usdRate: usdValuePerUser > 0 ? usdValuePerUser / amountPerUser : 0,
            txType: 'TIP', // Rain is a type of tip
            status: 'CONFIRMED',
          },
        })
      )
    );
    for (const { recipient, batchSignature } of logEntries) {
      logTransaction('TIP', {
        fromId: sender.discordId,
        toId: recipient.discordId,
        amount: amountPerUser,
        token: tokenSymbol,
        signature: batchSignature,
        status: 'SUCCESS',
      });
    }

    const winnerMentions = recipientWallets.map((r) => `<@${r.discordId}>`).join(', ');

    let recipientDescription: string;
    if (voiceChannelName && totalVoiceMembers !== null) {
      const cappedText =
        totalVoiceMembers > recipientWallets.length
          ? ` (**${recipientWallets.length} of ${totalVoiceMembers}** members randomly selected)`
          : ` (**${totalVoiceMembers}** members)`;
      recipientDescription = `**🔊 ${voiceChannelName}**${cappedText}`;
    } else if (role && roleName && totalRoleMembers !== null) {
      const cappedText =
        totalRoleMembers > recipientWallets.length
          ? ` (**${recipientWallets.length} of ${totalRoleMembers}** members randomly selected)`
          : ` (**${totalRoleMembers}** members)`;
      recipientDescription = `**<@&${role.id}>**${cappedText}`;
    } else {
      recipientDescription = `**${recipientWallets.length} active users**`;
    }

    const embed = new EmbedBuilder()
      .setTitle('🌧️ Making it Rain!')
      .setDescription(
        `**${interaction.user}** made it rain on ${recipientDescription}!\n\n` +
          `**Total Rain:** ${formatTokenAmount(totalAmountToken)} ${tokenSymbol}\n` +
          `**Each User Gets:** ${formatTokenAmount(amountPerUser)} ${tokenSymbol} (~$${usdValuePerUser.toFixed(2)})\n\n` +
          `**Lucky Winners:**\n${winnerMentions}\n\n` +
          `[View on Solscan](https://solscan.io/tx/${signature})`
      )
      .setColor(0x00aaff) // Cyan for rain
      .setThumbnail(
        'https://em-content.zobj.net/source/microsoft-teams/337/cloud-with-rain_1f327.png'
      )
      .setTimestamp();

    if (isAdjusted) {
      embed.setFooter({
        text: '⚠️ Amount automatically adjusted to fit available balance (minus rent/fees)',
      });
    }

    if (newWallets.length > 0) {
      embed.addFields({
        name: '🆕 New Wallets Created',
        value: `Created wallets for ${newWallets.length} lucky users!\nCheck your DMs! Use \`/balance\` to see your funds.`,
      });
    }

    await interaction.editReply({ embeds: [embed], components: [] });

    // DMs (with fallback for users who have DMs disabled)
    const failedDMs: string[] = [];

    for (const recipient of recipientWallets) {
      try {
        const user = await interaction.client.users.fetch(recipient.discordId);
        const isNew = newWallets.find((w) => w.id === recipient.discordId);

        let msg = `🌧️ **It's Raining!** You caught **${formatTokenAmount(amountPerUser)} ${tokenSymbol}** (~$${usdValuePerUser.toFixed(2)}) from ${interaction.user.username}!`;

        if (isNew) {
          msg += `\n\n**🔐 New Wallet Key:**\n\`\`\`\n${isNew.key}\n\`\`\`\n*Self-destructs in 15m.*`;
          const sentMsg = await user.send(msg);

          setTimeout(async () => {
            try {
              await sentMsg.edit('🔒 **Key removed for security.**');
            } catch {
              // Key redaction failed, non-critical
            }
          }, 900000);

          const guideEmbed = new EmbedBuilder()
            .setTitle('🚀 Welcome to FatTips')
            .setDescription('You just received Solana! Use `/balance` to check it.')
            .setColor(0x00aaff);
          await user.send({ embeds: [guideEmbed] });

          await prisma.user.update({
            where: { discordId: recipient.discordId },
            data: { seedDelivered: true },
          });
        } else {
          await user.send(msg);
        }
      } catch {
        const isNew = newWallets.find((w) => w.id === recipient.discordId);
        if (isNew) {
          failedDMs.push(recipient.discordId);
        }
      }
    }

    // Send public fallback for new users who couldn't receive DMs
    if (failedDMs.length > 0) {
      try {
        const mentions = failedDMs.map((id) => `<@${id}>`).join(' ');
        const clientId = interaction.client.user?.id;
        const installLink = `https://discord.com/oauth2/authorize?client_id=${clientId}`;

        const fallbackMsg =
          `💰 ${mentions} — You just received a tip from ${interaction.user} and a new wallet was created for you!\n` +
          `To access your wallet: **[Install FatTips](${installLink})** → then use \`/help\` for help`;

        await interaction.followUp({
          content: fallbackMsg,
          allowedMentions: { users: failedDMs },
        });
      } catch {
        // followUp failed, non-critical
      }
    }
  } catch (error: unknown) {
    console.error('Error in rain command:', error);
    try {
      await interaction.editReply({ content: '❌ An unexpected error occurred.', components: [] });
    } catch {
      // editReply failed
    }
  }
}

// Helpers (Same as tip.ts - in a real refactor, move to utils)
interface ParsedAmount {
  valid: boolean;
  type?: 'usd' | 'token' | 'max';
  value: number;
  token?: string;
  error?: string;
}

function parseAmountInput(input: string): ParsedAmount {
  const trimmed = input.trim().toLowerCase();
  if (trimmed === 'all' || trimmed === 'max') return { valid: true, type: 'max', value: 0 };

  const maxTokenMatch = trimmed.match(/^(all|max)\s*(sol|usdc|usdt)?$/i);
  if (maxTokenMatch)
    return { valid: true, type: 'max', value: 0, token: maxTokenMatch[2]?.toUpperCase() || 'SOL' };

  const usdMatch =
    trimmed.match(/^\$(\d+(?:\.\d+)?|\.\d+)\s*([a-zA-Z]*)?$/i) ||
    trimmed.match(/^(\d+(?:\.\d+)?|\.\d+)\$\s*([a-zA-Z]*)?$/i);
  if (usdMatch) {
    const value = parseFloat(usdMatch[1]);
    if (isNaN(value) || value <= 0) return { valid: false, value: 0, error: 'Invalid USD amount' };
    return { valid: true, type: 'usd', value, token: usdMatch[2]?.toUpperCase() };
  }

  const tokenMatch = trimmed.match(/^(\d+\.?\d*)\s*(SOL|USDC|USDT)$/i);
  if (tokenMatch) {
    const value = parseFloat(tokenMatch[1]);
    if (isNaN(value) || value <= 0)
      return { valid: false, value: 0, error: 'Invalid token amount' };
    return { valid: true, type: 'token', value, token: tokenMatch[2].toUpperCase() };
  }

  return { valid: false, value: 0, error: 'Invalid format. Try: $5, 0.5 SOL, or max' };
}

function formatTokenAmount(amount: number): string {
  if (amount < 0.0001) return amount.toExponential(2);
  if (amount < 1) return amount.toFixed(6);
  if (amount < 100) return amount.toFixed(4);
  return amount.toFixed(2);
}
