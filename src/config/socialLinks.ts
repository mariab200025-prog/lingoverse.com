/**
 * Centralized official social links for LingoWorld AI & creator Sajid Khan.
 * Replace the blank ("") URLs below with your real links when ready.
 */

export interface SocialLinkEntry {
  id: 'youtube' | 'facebook' | 'tiktok' | 'instagram' | 'whatsapp';
  label: string;
  url: string;
  description: string;
}

export const SOCIAL_LINKS: SocialLinkEntry[] = [
  {
    id: 'youtube',
    label: 'YouTube',
    url: '',
    description: 'Language tutorials, speaking sessions, and platform walkthroughs.',
  },
  {
    id: 'facebook',
    label: 'Facebook',
    url: '',
    description: 'Community updates, learner tips, and announcements.',
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    url: '',
    description: 'Quick daily pronunciation and vocabulary clips.',
  },
  {
    id: 'instagram',
    label: 'Instagram',
    url: '',
    description: 'Visual grammar cards, phrases, and behind-the-scenes updates.',
  },
  {
    id: 'whatsapp',
    label: 'WhatsApp Channel',
    url: '',
    description: 'Direct daily speaking prompts and new feature releases.',
  },
];
