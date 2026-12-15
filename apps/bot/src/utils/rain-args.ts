/**
 * Parser for prefix rain arguments.
 *
 * Accepted forms:
 *   f rain $10 5
 *   f rain $10 for 5
 *   f rain $10 for 5 people
 *   f rain $10 to 5 users
 *   f rain 0.5 SOL 5
 *   f rain @role $10 for 3
 *   f rain vc $10 for 3 people
 *
 * The amount is the first numeric (or "max"/"all") token. A later bare
 * integer is the winner count, regardless of whether it is preceded by a
 * connector ("for", "to") or followed by a noun ("people", "users").
 */

const ROLE_MENTION = /<@&(\d+)>/;
const VOICE_KEYWORD = /^(vc|voice)$/i;
const TOKEN_KEYWORD = /^(SOL|USDC|USDT)$/i;
const COUNT_CONNECTOR = /^(for|to|of|among|random)$/i;
const COUNT_NOUN = /^(people|person|ppl|users|user|members|member|humans|human|p)$/i;
const BARE_INTEGER = /^\d+$/;

/** Discord caps rain at 25 winners. */
export const MAX_RAIN_WINNERS = 25;

export interface RainArgs {
  roleArg: string | null;
  roleId: string | null;
  isVoiceRain: boolean;
  tokenArg: string | null;
  amountArg: string | null;
  count: number | null;
}

/** Parse a token like "$5", "5$", "0.5", or "10" into a number. */
function parseNumericToken(token: string): number | null {
  const cleaned = token.replace(/^\$/, '').replace(/\$$/, '');
  if (!/^\d*\.?\d+$/.test(cleaned)) return null;

  const value = parseFloat(cleaned);
  return Number.isFinite(value) ? value : null;
}

export function parseRainArgs(args: string[]): RainArgs {
  const roleArg = args.find((arg) => ROLE_MENTION.test(arg)) ?? null;
  const roleId = roleArg ? (roleArg.match(ROLE_MENTION)?.[1] ?? null) : null;
  const tokenArg = args.find((arg) => TOKEN_KEYWORD.test(arg)) ?? null;
  const isVoiceRain = !roleId && args.some((arg) => VOICE_KEYWORD.test(arg));

  // Drop everything that is not the amount or the count.
  const content = args.filter(
    (arg) =>
      arg !== roleArg &&
      !(tokenArg && arg.toLowerCase() === tokenArg.toLowerCase()) &&
      !VOICE_KEYWORD.test(arg) &&
      !COUNT_CONNECTOR.test(arg) &&
      !COUNT_NOUN.test(arg)
  );

  let amountIndex = content.findIndex(
    (token) => /\$/.test(token) || /\./.test(token) || /^(max|all)$/i.test(token)
  );
  if (amountIndex === -1) {
    amountIndex = content.findIndex(
      (token) => parseNumericToken(token) !== null || /^(max|all)$/i.test(token)
    );
  }

  const amountArg = amountIndex === -1 ? null : content[amountIndex];

  let count: number | null = null;
  if (amountArg !== null) {
    for (let i = 0; i < content.length; i++) {
      if (i === amountIndex || !BARE_INTEGER.test(content[i])) continue;

      const parsed = parseInt(content[i], 10);
      if (parsed > 0) count = Math.min(parsed, MAX_RAIN_WINNERS);
      break;
    }
  }

  return { roleArg, roleId, isVoiceRain, tokenArg, amountArg, count };
}
