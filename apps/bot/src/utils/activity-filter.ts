/**
 * Filters low-effort messages out of rain activity tracking.
 *
 * Channel rain picks winners from users who sent a message in the channel
 * within the activity window. Without this filter, posting "gg", "good luck",
 * "nice gl", or a lone emoji would be enough to qualify. A message counts only
 * if it has at least two words and at least one word that is not filler.
 */

const FILLER_WORDS = [
  // Gaming shorthand
  'gg',
  'ggs',
  'ggwp',
  'wp',
  'gl',
  'glhf',
  'hf',
  'gm',
  'gn',
  'gmgm',
  'lfg',
  'wgmi',
  'wagmi',
  'ez',
  'gz',
  // Congratulations and thanks
  'congrats',
  'congratulations',
  'grats',
  'ty',
  'tysm',
  'tyvm',
  'thx',
  'thanks',
  'thank',
  'thanku',
  'thankyou',
  'cheers',
  'np',
  'welcome',
  'youre',
  'ure',
  'you',
  'u',
  // Affirmations and laughter
  'yep',
  'yes',
  'ye',
  'yeah',
  'ya',
  'yup',
  'ok',
  'okay',
  'okok',
  'k',
  'kk',
  'sure',
  'alright',
  'aight',
  'true',
  'facts',
  'fax',
  'same',
  'this',
  'real',
  'fr',
  'ong',
  'bet',
  'word',
  'lol',
  'lmao',
  'lmfao',
  'rofl',
  'haha',
  'hahaha',
  'hehe',
  'hehehe',
  'xd',
  'bruh',
  'sheesh',
  'hmm',
  // Hype, praise, and reactions
  'nice',
  'noice',
  'wow',
  'dam',
  'damn',
  'omg',
  'holy',
  'moly',
  'awesome',
  'amazing',
  'great',
  'excellent',
  'cool',
  'first',
  'moon',
  'pump',
  'hype',
  // Greetings and well-wishes
  'yo',
  'hi',
  'hey',
  'hello',
  'sup',
  'hru',
  'morning',
  'night',
  'good',
  'luck',
  'goodluck',
  'best',
  'wish',
  'wishes',
  'bestwishes',
  // Filler verbs and connectives
  'go',
  'send',
  'let',
  's',
  'to',
  'the',
  'it',
  'so',
  'too',
  'much',
  'no',
  'problem',
  'one',
  'please',
  'pls',
  'sorry',
  'again',
  'joined',
  'late',
  'chill',
  'fah',
  'carry',
  'on',
  'miss',
  'missed',
  'mist',
  'misses',
  'missd',
  'missin',
  'missing',
  // Address words
  'bro',
  'brother',
  'guys',
  'guy',
  'all',
  'everyone',
  'everybody',
  'fam',
  'friends',
  'man',
  'sir',
  'mate',
  'homie',
  'homies',
  'chat',
];

// Allow repeated letters ("gggg", "noooo", "tyyy") by matching each letter
// one or more times.
const FILLER_PATTERNS = FILLER_WORDS.map(
  (word) => new RegExp(`^${[...word].map((char) => `${char}+`).join('')}$`)
);

function isFillerToken(token: string): boolean {
  // Single characters and bare numbers carry no conversational content and
  // are a common way to pad filler ("gg 1", "gg x").
  if (token.length === 1 || /^\d+$/.test(token)) return true;

  return FILLER_PATTERNS.some((pattern) => pattern.test(token));
}

/** Minimum number of words a message needs to count as activity. */
const MIN_MESSAGE_WORDS = 2;

/** At least one word must be non-filler, so multi-word filler like "best wishes" fails. */
const MIN_CONTENT_WORDS = 1;

/** True if a message should count as activity for rain eligibility. */
export function isMeaningfulChatMessage(content: string, hasAttachments = false): boolean {
  const normalized = normalizeMessageContent(content);

  // A media post is real activity, but a filler caption ("gg" + image) is not.
  if (normalized.length === 0) return hasAttachments;

  const tokens = normalized.split(' ');
  if (tokens.length < MIN_MESSAGE_WORDS) return false;

  const contentWords = tokens.filter((token) => !isFillerToken(token)).length;
  return contentWords >= MIN_CONTENT_WORDS;
}

/** Strip Discord tokens/emoji/punctuation and normalize whitespace. */
export function normalizeMessageContent(content: string): string {
  return content
    .normalize('NFKC') // fullwidth/stylized letters -> ASCII equivalents
    .replace(/<a?:[^:>]+:\d+>/g, ' ') // custom emoji <:name:id> / <a:name:id>
    .replace(/<@[!&]?\d+>/g, ' ') // user and role mentions
    .replace(/<#\d+>/g, ' ') // channel mentions
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ') // emoji, punctuation, symbols
    .replace(/\s+/g, ' ')
    .trim();
}
