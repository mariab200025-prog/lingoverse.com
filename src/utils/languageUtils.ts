import type { LanguageConfig, LanguageRegion, LanguageSupportTier } from '../types';

export function filterLanguages(
  languages: LanguageConfig[],
  query: string,
  region: LanguageRegion | 'All' = 'All',
  tier: LanguageSupportTier | 'all' = 'all'
): LanguageConfig[] {
  const q = query.trim().toLowerCase();
  return languages.filter((lang) => {
    if (region !== 'All' && lang.region !== region) return false;
    if (tier !== 'all' && lang.supportTier !== tier) return false;
    if (!q) return true;
    return (
      lang.name.toLowerCase().includes(q) ||
      lang.nativeName.toLowerCase().includes(q) ||
      lang.code.toLowerCase().includes(q) ||
      lang.script.toLowerCase().includes(q) ||
      lang.region.toLowerCase().includes(q)
    );
  });
}

export function getSupportTierLabel(tier: LanguageSupportTier): string {
  switch (tier) {
    case 'full':
      return 'Full voice & AI';
    case 'partial_speech':
      return 'AI + audio transcribe';
    case 'text_first':
      return 'AI text & transcribe';
  }
}

export function getSupportTierDetail(tier: LanguageSupportTier): string {
  switch (tier) {
    case 'full':
      return 'Supports browser Web Speech recognition, AI tutoring, streaming neural TTS, and cloud audio transcription fallback.';
    case 'partial_speech':
      return 'Supports AI tutoring, neural TTS, and recorded audio transcription. Live browser Web Speech API support varies by OS and browser.';
    case 'text_first':
      return 'Full AI text tutoring, grammar explanations, and vocabulary. Spoken pronunciation accuracy and browser STT may be limited—use Record & Transcribe when speaking.';
  }
}

export interface LanguageCapabilityMatrix {
  voiceInput: string;
  voiceOutput: string;
  translation: string;
}

export function getLanguageCapabilityMatrix(tier: LanguageSupportTier): LanguageCapabilityMatrix {
  switch (tier) {
    case 'full':
      return {
        voiceInput: 'Live STT',
        voiceOutput: 'Neural TTS',
        translation: 'Full translation',
      };
    case 'partial_speech':
      return {
        voiceInput: 'Record STT',
        voiceOutput: 'Neural TTS',
        translation: 'Full translation',
      };
    case 'text_first':
      return {
        voiceInput: 'Record STT (limited)',
        voiceOutput: 'Text-first audio',
        translation: 'Text translation',
      };
  }
}
