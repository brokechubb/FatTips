/**
 * Filters low-effort messages out of rain activity tracking.
 *
 * Channel rain picks winners from users who sent a message in the channel
 * within the activity window. Without this filter, posting "gg", "good luck",
 * "nice gl", or a lone emoji would be enough to qualify. A message counts only
 * if it has at least two words and at least one word that is not filler.
 *
 * Filler includes reactions, greetings, address words, pronouns, auxiliaries,
 * and other function words, plus rain-farm vocabulary (win/luck/rain/grind/
 * active/...). Shorthand thanks ("ty") is filler; full thank-you messages
 * still count.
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
  // Greetings
  'yo',
  'hi',
  'hey',
  'hello',
  'sup',
  'hru',
  'morning',
  'night',
  // Congratulations and well-wishes
  'congrats',
  'congratulations',
  'grats',
  'good',
  'luck',
  'goodluck',
  'best',
  'wish',
  'wishes',
  'bestwishes',
  // Core affirmations and laughter
  'yep',
  'yes',
  'ye',
  'yeah',
  'ya',
  'yup',
  'ok',
  'okay',
  'okok',
  'kk',
  'sure',
  'alright',
  'aight',
  'fr',
  'ong',
  'same',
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
  // Core praise
  'nice',
  'noice',
  // Filler verbs and connectives
  'go',
  'send',
  'let',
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
  // Pronouns, auxiliary verbs, and function words
  'and',
  'or',
  'but',
  'of',
  'for',
  'in',
  'at',
  'by',
  'with',
  'as',
  'from',
  'into',
  'about',
  'if',
  'then',
  'than',
  'that',
  'this',
  'these',
  'those',
  'there',
  'here',
  'after',
  'another',
  'what',
  'when',
  'where',
  'why',
  'how',
  'who',
  'which',
  'i',
  'im',
  'me',
  'my',
  'mine',
  'you',
  'u',
  'ur',
  'your',
  'yours',
  'youre',
  're',
  've',
  'll',
  'we',
  'us',
  'our',
  'they',
  'them',
  'their',
  'he',
  'him',
  'his',
  'she',
  'her',
  'its',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'being',
  'am',
  'do',
  'does',
  'did',
  'done',
  'don',
  'doesn',
  'didn',
  'isn',
  'aren',
  'wasn',
  'weren',
  'couldn',
  'wouldn',
  'shouldn',
  'dont',
  'cant',
  'wont',
  'didnt',
  'not',
  'check',
  'have',
  'has',
  'had',
  'will',
  'would',
  'can',
  'could',
  'should',
  'may',
  'might',
  'must',
  'shall',
  'gonna',
  'gotta',
  'wanna',
  'get',
  'got',
  'getting',
  'made',
  'make',
  'maybe',
  'guess',
  'say',
  'says',
  'said',
  'just',
  'now',
  'today',
  'very',
  'really',
  'still',
  'even',
  'only',
  'ever',
  'never',
  'always',
  'already',
  'finally',
  'back',
  'up',
  'down',
  'out',
  'over',
  'under',
  'through',
  'any',
  'some',
  'more',
  'most',
  'many',
  'few',
  'every',
  'yea',
  'rn',
  'bru',
  'tho',
  'though',
  // Shorthand thanks
  'ty',
  'tysm',
  'tyvm',
  'thx',
  'tq',
  // Rain, win, and luck farm vocabulary
  'rain',
  'raining',
  'rained',
  'raindrop',
  'raindrops',
  'win',
  'wins',
  'winning',
  'won',
  'winner',
  'winners',
  'lucky',
  'luckiest',
  'luckily',
  'grind',
  'grinding',
  'grindin',
  'loveing',
  'loving',
  'active',
  'forever',
  'coming',
  'turn',
  'draw',
  'chances',
  'keep',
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
