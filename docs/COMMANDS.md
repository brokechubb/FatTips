# FatTips Command Reference

**Last Updated:** 2026-12-15
**Applies to:** Discord bot (slash + prefix commands)

FatTips exposes every action twice: as a **slash command** (`/tip`) and as a **prefix command**
(`ftip`, `frain`, …). The prefix defaults to `f` and can be changed per server by admins with
`fsetprefix <new>` (max 10 characters, no spaces).

Notation: `<required>`, `[optional]`. Amounts accept `$5` (USD, converted live through Jupiter),
`0.5 SOL`, `10 USDC`, `10 USDT`, `all`, or `max`.

---

## Quick Reference

| Action                                    | Slash          | Prefix                               |
| ----------------------------------------- | -------------- | ------------------------------------ |
| Tip users                                 | `/tip`         | `ftip` / `ftip @user $5`             |
| Rain on active chatters, a role, or voice | `/rain`        | `frain`                              |
| See who is rain-eligible                  | `/active`      | — (slash only)                       |
| Tip your voice channel                    | `/vctip`       | `fvctip`                             |
| Create an airdrop                         | `/airdrop`     | `fairdrop`                           |
| Send to an external wallet                | `/send`        | `fsend`                              |
| Withdraw (alias of send)                  | `/withdraw`    | `fwithdraw`                          |
| Swap tokens                               | `/swap`        | `fswap`                              |
| Balance & address                         | `/balance`     | `fbalance` (redirects to `/balance`) |
| Deposit address + QR                      | `/deposit`     | `fdeposit`                           |
| Transaction history                       | `/history`     | `fhistory`                           |
| Tipping stats                             | `/stats`       | `fstats`                             |
| Leaderboards                              | `/leaderboard` | `fleaderboard` / `flb`               |
| Wallet management                         | `/wallet`      | `fwallet`                            |
| Command list                              | `/help`        | `fhelp`                              |
| Server settings (admin)                   | `/config`      | `fsetrole`, `ftoggle`, `fsetprefix`  |

---

## Wallet & Funds

### `/balance` — `fbalance`, `fbal`, `fbals` (redirect)

Shows your wallet address, SOL/USDC/USDT balances, and current USD estimate. The slash command is
ephemeral (only you see it).

The prefix command does **not** print balances: it replies with a notice pointing to the private
`/balance` slash command, so balances never appear publicly in a channel.

### `/deposit` — `fdeposit`

Shows your Solana address with a QR code. Deposits work from any Solana wallet (Phantom, Solflare,
…). The slash command is ephemeral and can also DM you the address if DMs are open.

### `/history [limit]` — `fhistory`

Lists recent on-chain transactions for your wallet, enriched with FatTips labels (who you tipped,
airdrops, etc.) and linked to Solscan.

- Slash: default 5, max 10.
- Prefix: last 3 only; use `/history` for more.

### `/wallet action:<action>` — `fwallet create|export-key`

| Action       | Slash                       | Prefix               | Notes                                                                      |
| ------------ | --------------------------- | -------------------- | -------------------------------------------------------------------------- |
| `create`     | `/wallet action:create`     | `fwallet create`     | Creates a wallet and DMs the private key (self-destructs after 15 minutes) |
| `export`     | `/wallet action:export`     | —                    | DMs the BIP39 recovery phrase                                              |
| `export-key` | `/wallet action:export-key` | `fwallet export-key` | DM-only; reveals the raw private key                                       |
| `clear-dms`  | `/wallet action:clear-dms`  | —                    | Deletes bot DMs from your DM history                                       |

Wallets are created automatically for recipients who don't have one yet (tips, rain, vctip,
airdrops), and new wallet holders receive their key by DM.

---

## Tipping

### `/tip` — `ftip`

```text
/tip recipients:@alice amount:$5 [token:SOL] [mode:split]
/tip recipients:@alice @bob amount:$5 mode:each
ftip @alice $5
ftip $5 @alice
```

| Option       | Required | Description                                                  |
| ------------ | -------- | ------------------------------------------------------------ |
| `recipients` | yes      | One or more user mentions                                    |
| `amount`     | yes      | `$5`, `0.5 SOL`, `10 USDC`, `all`, `max`                     |
| `token`      | no       | SOL (default), USDC, USDT                                    |
| `mode`       | no       | `split` (default, total divided) or `each` (amount per user) |

- Reply to any message with `ftip $5` to tip its author.
- You cannot tip yourself or the bot. Role mentions are redirected to `/rain`.
- Minimum per recipient: **0.0001 SOL** or **0.01 USDC/USDT**.
- A rent reserve (~0.00065 SOL) stays in your wallet for fees; `all`/`max` leaves it behind.

### `/send` / `/withdraw` — `fsend`, `fwithdraw`

Send to any external Solana address. `/withdraw` is an alias of `/send` with identical options.

```text
/send address:9HMq... amount:$20 token:USDC
/send                      # Opens the form (address, then amount)
fsend 9HMq... $20
fwithdraw 9HMq... all
```

| Option    | Required | Description                                                  |
| --------- | -------- | ------------------------------------------------------------ |
| `address` | no       | Solana address; omit to open the modal form                  |
| `amount`  | no       | `$5`, `0.5 SOL`, `all`, `max`; omit to open the amount modal |
| `token`   | no       | SOL (default), USDC, USDT                                    |

### `/swap` — `fswap`

Swap between SOL, USDC, and USDT through Jupiter. Gasless swaps are used where Jupiter supports
them.

```text
/swap amount:1.5 from:SOL to:USDC
/swap amount:$50 from:USDC to:USDT
/swap amount:max from:SOL to:USDC
fswap 1 SOL USDC
fswap $50 USDC USDT
```

---

## Community

### `/active [scope]` — slash only, ephemeral

Shows who rain would pick from **right now**. Only the person who runs it sees the reply.

```text
/active                 # Active chatters in this channel (recent activity)
/active scope:voice     # Everyone sitting in voice channels
```

- Excludes bots. You are included when you're active and marked **(you)**.
- Respects the server's rain role gate and reports how many active members are hidden by it.
- Flags members without a wallet, and notes when rain is disabled.
- Channel scope uses the same activity rules as channel rain (see below).

### `/rain` — `frain`

Randomly distribute tokens to active chatters, role members, or a voice channel.

```text
/rain amount:$10 count:5
/rain amount:$10 role:@Members
/rain amount:$10 voice:true
/rain amount:$5 count:10 mode:each
/rain amount:100 token:USDC count:10
```

| Option   | Required | Description                                                                     |
| -------- | -------- | ------------------------------------------------------------------------------- |
| `amount` | yes      | Total in `split` mode, per-user in `each` mode                                  |
| `count`  | no       | Winners, 1–25. Default 5 for channel rain; all eligible (max 25) for role/voice |
| `role`   | no       | Rain on role members instead of channel activity                                |
| `voice`  | no       | Rain on your current voice channel (`role` and `voice` are mutually exclusive)  |
| `mode`   | no       | `split` (default) or `each`                                                     |
| `token`  | no       | SOL (default), USDC, USDT                                                       |

Prefix forms (the `for N` part is optional; legacy `frain $10 5` still works):

```text
frain $10 5
frain $5 for 3
frain $5 for 3 people
frain $5 to 3 users
frain @role $5 for 3
frain vc $5 for 3
frain 0.5 SOL for 3
```

**How winners are chosen (channel rain)**

- Activity is tracked per channel over a rolling recent-activity window (the exact length is intentionally not published).
- A message counts only if it has **at least two words** and **at least one non-filler word**.
  `gg`, `good luck`, `nice gl`, `lol`, `gm`, emoji-only messages, and prefix bot commands do not
  count. Function words, shorthand thanks (`ty`), and win/luck/rain/grind/active farm phrases are
  also filler; full thank-you messages still count. Media posts count; a filler caption on an
  attachment does not.
- Winners are a uniform random selection among everyone who qualifies — one qualifying message is
  as good as many.
- You and bots are never selected.
- Role and voice rain draw from the role/voice channel instead of chat activity.

**Access control**

- Rain respects the per-server rain gate (`rainRoleId`) and on/off switch (`rainEnabled`) for both
  creating and receiving. Admins bypass the role gate but not the on/off switch.
- See [Per-server access control](#per-server-access-control).

### `/vctip` — `fvctip`

Tip everyone currently in your voice channel (excluding you and bots). This is a one-shot tip, not
a random draw. Voice tips are **not** affected by the rain role gate or the rain on/off switch.

```text
/vctip amount:$10
/vctip amount:$10 mode:each
/vctip amount:$10 token:USDC
fvctip $10          # Split $10 across the channel
fvctip $10 5        # Tip 5 random members
```

| Option   | Required | Description                                    |
| -------- | -------- | ---------------------------------------------- |
| `amount` | yes      | Total in `split` mode, per-user in `each` mode |
| `mode`   | no       | `split` (default) or `each`                    |
| `token`  | no       | SOL (default), USDC, USDT                      |

Recipients are capped at **25** per transaction (randomly selected if the channel is larger).

### `/airdrop` — `fairdrop`

Create a claim-button airdrop that settles automatically.

```text
/airdrop amount:$10 duration:10m
/airdrop amount:1 SOL duration:30m max-winners:5
fairdrop $10 10m
fairdrop 0.5 SOL 1h 10   # amount, duration, max winners
```

| Option        | Required | Description                                          |
| ------------- | -------- | ---------------------------------------------------- |
| `amount`      | yes      | Minimum **$1.00** (USD value); **SOL only**          |
| `duration`    | yes      | At least 10 seconds: `10s`, `10m`, `1h`, `24h`, `7d` |
| `max-winners` | no       | Stop accepting claims after N winners                |

- Funds are escrowed in a pooled wallet and paid out at expiry (or when `max-winners` is reached).
- Unclaimed funds are reclaimed to the creator.
- The airdrop message is closed before payouts start.
- Airdrops respect the airdrop gate (`airdropRoleId`) and on/off switch (`airdropEnabled`).
- SOL airdrops are rejected when the gas buffer would exceed 50% of the total cost; use USDC/USDT
  or a larger amount.

---

## Stats & Leaderboards

### `/stats` — `fstats`

Your own tipping stats (ephemeral on slash): sent, received, airdrops created, and airdrops won
with per-token totals and USD estimates. It always shows **your** stats — there is no user option.

### `/leaderboard [type] [limit]` — `fleaderboard`, `flb`

```text
/leaderboard type:airdrops        # Top airdrop creators (default)
/leaderboard type:rain            # Top rain senders
/leaderboard type:guild           # Server-wide stats
/leaderboard type:rain limit:20
flb rain 10
```

`limit` defaults to 10 and is capped at 20. Distributed amounts are grouped per token and include a
current-price USD estimate.

### `/help` — `fhelp`

Lists every command with your server's actual prefix.

---

## Server Administration

### `/config` — admin only, slash

```text
/config view
/config role feature:<Airdrop|Rain> role:@Members
/config role feature:<Airdrop|Rain>            # Omit role to clear the gate
/config toggle feature:<Airdrop|Rain> enabled:<true|false>
```

| Subcommand | Description                                                     |
| ---------- | --------------------------------------------------------------- |
| `view`     | Show the current gate roles and feature switches                |
| `role`     | Set/clear the role required to create **and** receive a feature |
| `toggle`   | Enable/disable airdrops or rain entirely                        |

### `fsetrole <airdrop|rain> @Role` / `fsetrole <airdrop|rain> clear`

Prefix equivalent of `/config role`. Admin only. `@everyone` cannot be used as a gate.

### `ftoggle <airdrop|rain> [on|off]`

Prefix equivalent of `/config toggle`. Omit `on|off` to flip the current state. Admin only.
Run `ftoggle` with no feature to see the current switch states.

### `fsetprefix <new_prefix>`

Change the server's prefix. Admin only. Max 10 characters, no spaces. Run `fsetprefix` with no
argument to see the current prefix.

---

## Per-Server Access Control

Each gated feature has two independent settings:

| Setting       | Field                            | Effect                                                                                                            |
| ------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Role gate     | `airdropRoleId` / `rainRoleId`   | Only members with the role (plus admins) can **create** and **receive/claim** the feature. `null` = unrestricted. |
| On/off switch | `airdropEnabled` / `rainEnabled` | When `false`, nobody (including admins) can create or receive the feature.                                        |

Notes:

- The rain gate applies to channel, role, and voice rain, for both the creator and the recipients.
- Voice tips (`/vctip`, `fvctip`) are **not** gated by rain and ignore the rain switch.
- Airdrops that were already active when airdrops were disabled finish settling with the members
  who claimed before the switch.
- Changes take effect within 60 seconds (settings are cached).

---

## Where Commands Work

| Interface                 | Availability                                                                                                                  |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Slash commands            | Any server the app is installed in; DMs and private channels for wallet, tip, send, swap, history, stats, and help            |
| Prefix commands           | Servers where FatTips is a member (needs the Message Content intent); in DMs the prefix is optional (`balance` or `fbalance`) |
| Servers only (not in DMs) | `/active`, `/airdrop`, `/config`, `/leaderboard`, `/rain`, `/vctip`                                                           |

Slash commands also work when FatTips is **user-installed** (used from your account in servers where the bot is not a member). Prefix commands do not: they need the bot in the server to receive messages. Commands that read live server state (`/active`, role/voice `/rain`, `/vctip`, `/airdrop`) need the bot to be a server member; `/config` and `/leaderboard` only need a server context.

---

## Amounts, Tokens & Limits

- **Tokens:** SOL, USDC, USDT. Airdrops are SOL-only.
- **USD amounts:** `$5` is converted at the current Jupiter price; recipients receive tokens.
- **`all` / `max`:** uses the full spendable balance, leaving the rent reserve and fee buffer.
- **Rent reserve:** ~0.00065 SOL per wallet is kept so the account stays active.
- **Per-recipient minimum:** 0.0001 SOL / 0.01 USDC / 0.01 USDT.
- **Max recipients per rain/vctip:** 25.
- **Rain activity window:** rolling recent activity; the exact length is intentionally undisclosed.
- **Airdrop minimum duration:** 10 seconds; minimum value: $1.00.
- **History:** slash max 10 entries; prefix last 3.
- **Leaderboard limit:** max 20.

---

## Slash vs Prefix Differences

| Capability                | Slash                            | Prefix                           |
| ------------------------- | -------------------------------- | -------------------------------- |
| Multi-user tip            | `recipients` (multiple mentions) | Multiple mentions in the message |
| Reply-to-tip              | —                                | `ftip $5` as a reply             |
| Modal forms               | `/send`, `/withdraw`             | —                                |
| Rain `mode:each`          | ✓                                | — (always split)                 |
| Rain `for N` / `N people` | `count` option                   | ✓ (`frain $5 for 3 people`)      |
| `/active`                 | ✓ (ephemeral)                    | —                                |
| `/wallet export` (BIP39)  | ✓                                | —                                |
| `/wallet clear-dms`       | ✓                                | —                                |
| Feature gates             | `/config role`                   | `fsetrole`                       |
| Feature toggles           | `/config toggle`                 | `ftoggle`                        |

---

## Related Documentation

- [README](../README.md) — feature overview and setup
- [API.md](./API.md) — REST API reference
- [ARCHITECTURE_SUMMARY.md](./ARCHITECTURE_SUMMARY.md) — system overview
