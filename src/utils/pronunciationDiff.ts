/**
 * Pure Unicode-aware word alignment & diff utilities for Pronunciation Coach.
 * Produces factual token comparisons without inventing fake percentage accuracy scores.
 */

export type WordDiffStatus = 'match' | 'missing' | 'substituted' | 'extra';

export interface AlignedWordToken {
  expected: string | null;
  spoken: string | null;
  status: WordDiffStatus;
}

export interface PronunciationDiffResult {
  tokens: AlignedWordToken[];
  expectedCount: number;
  spokenCount: number;
  matchedCount: number;
  missingWords: string[];
  extraWords: string[];
  substitutedPairs: Array<{ expected: string; spoken: string }>;
  isExactMatch: boolean;
}

const CJK_REGEX = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

export function normalizeWordToken(raw: string): string {
  return raw
    .normalize('NFKC')
    .toLowerCase()
    // Strip Unicode punctuation and common apostrophe/dash marks
    .replace(/[\p{P}\p{S}]+/gu, '')
    // Remove Arabic/Hebrew diacritics (harakat/niqqud) so STT matches unvocalized text fairly
    .replace(/[\u064b-\u065f\u0670\u0591-\u05c7]/g, '')
    .trim();
}

export function tokenizeForAlignment(sentence: string): Array<{ display: string; normalized: string }> {
  const trimmed = sentence.trim();
  if (!trimmed) return [];

  // For CJK scripts without spaces, segment into individual non-punctuation characters
  if (CJK_REGEX.test(trimmed) && !trimmed.includes(' ')) {
    const chars = Array.from(trimmed);
    return chars
      .map((ch) => ({ display: ch, normalized: normalizeWordToken(ch) }))
      .filter((t) => t.normalized.length > 0);
  }

  return trimmed
    .split(/\s+/)
    .map((part) => ({
      display: part.replace(/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu, '') || part,
      normalized: normalizeWordToken(part),
    }))
    .filter((t) => t.normalized.length > 0);
}

/**
 * Align expected and spoken sentences using Levenshtein dynamic programming.
 */
export function alignPronunciationWords(expectedSentence: string, spokenSentence: string): PronunciationDiffResult {
  const exp = tokenizeForAlignment(expectedSentence);
  const spk = tokenizeForAlignment(spokenSentence);
  const m = exp.length;
  const n = spk.length;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;

  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = exp[i - 1].normalized === spk[j - 1].normalized ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1, // missing word
        dp[i][j - 1] + 1, // extra word
        dp[i - 1][j - 1] + cost // match or substitution
      );
    }
  }

  const tokens: AlignedWordToken[] = [];
  let i = m;
  let j = n;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && exp[i - 1].normalized === spk[j - 1].normalized && dp[i][j] === dp[i - 1][j - 1]) {
      tokens.push({ expected: exp[i - 1].display, spoken: spk[j - 1].display, status: 'match' });
      i -= 1;
      j -= 1;
    } else if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + 1) {
      tokens.push({ expected: exp[i - 1].display, spoken: spk[j - 1].display, status: 'substituted' });
      i -= 1;
      j -= 1;
    } else if (i > 0 && dp[i][j] === dp[i - 1][j] + 1) {
      tokens.push({ expected: exp[i - 1].display, spoken: null, status: 'missing' });
      i -= 1;
    } else {
      tokens.push({ expected: null, spoken: spk[j - 1].display, status: 'extra' });
      j -= 1;
    }
  }
  tokens.reverse();

  const missingWords: string[] = [];
  const extraWords: string[] = [];
  const substitutedPairs: Array<{ expected: string; spoken: string }> = [];
  let matchedCount = 0;

  for (const t of tokens) {
    if (t.status === 'match') matchedCount += 1;
    else if (t.status === 'missing' && t.expected) missingWords.push(t.expected);
    else if (t.status === 'extra' && t.spoken) extraWords.push(t.spoken);
    else if (t.status === 'substituted' && t.expected && t.spoken) {
      substitutedPairs.push({ expected: t.expected, spoken: t.spoken });
    }
  }

  return {
    tokens,
    expectedCount: m,
    spokenCount: n,
    matchedCount,
    missingWords,
    extraWords,
    substitutedPairs,
    isExactMatch: m > 0 && matchedCount === m && extraWords.length === 0 && substitutedPairs.length === 0,
  };
}
