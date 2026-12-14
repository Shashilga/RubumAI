export type BriefingFormat = 'digest' | 'verbatim' | 'podcast';

export type VoiceId = 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';

export interface VoiceOption {
  id: VoiceId;
  name: string;
  tone: string;
  description: string;
}

export interface DialogueLine {
  speaker: 'Alex' | 'Sam';
  text: string;
}

export interface BriefingChapter {
  id: string;
  title: string;
  narrationText: string;
  dialogue?: DialogueLine[];
  estimatedSeconds: number;
  actualDurationSeconds?: number;
}

export interface BriefingTrack {
  id: string;
  title: string;
  summary: string;
  sourceCategory: string;
  sourceWordCount: number;
  format: BriefingFormat;
  voice: VoiceId;
  createdAt: string;
  chapters: BriefingChapter[];
  played: boolean;
  isDemo?: boolean;
  priorityScore?: number;
  priorityCategory?: string;
  isUrgent?: boolean;
  matchScore?: number;
}

export interface DocumentAnalysisResult {
  title: string;
  summary: string;
  sourceCategory: string;
  sourceWordCount: number;
  chapters: BriefingChapter[];
  extractedContext: string;
  keyFacts: string[];
  fileName: string;
}

export interface ResearchRunRecord {
  id?: number;
  interactionId: string;
  topic: string;
  status: string;
  thoughts?: string[];
  reportMarkdown?: string | null;
  createdAt?: string;
}

export interface MusicClipRecord {
  id?: number;
  prompt: string;
  model: 'lyria-3-clip-preview' | 'lyria-3-pro-preview';
  lyrics?: string | null;
  audioDataUrl?: string;
  createdAt?: string;
}

export interface SemanticMatchResult {
  id: string;
  similarity: number;
}

export interface TriageScoreResult {
  id: string;
  isUrgent: boolean;
  urgentProbability: number;
  topicBucket: string;
  depthScore: number;
  normalizedScore: number;
}

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  size?: string;
  webViewLink?: string;
}

export interface CalendarEventItem {
  id: string;
  summary: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  start: {
    dateTime?: string;
    date?: string;
    timeZone?: string;
  };
  end: {
    dateTime?: string;
    date?: string;
    timeZone?: string;
  };
  attendees?: Array<{
    email?: string;
    displayName?: string;
    responseStatus?: string;
  }>;
}

export type QueueFilter = 'all' | 'unplayed' | 'completed';

export type AppView = 'studio' | 'create' | 'research' | 'music' | 'calendar' | 'commute';

export type MobileTab = 'playlist' | 'create' | 'research' | 'calendar' | 'music' | 'player';

export const SPEED_PRESETS = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0] as const;

export const VOICE_OPTIONS: VoiceOption[] = [
  {
    id: 'Kore',
    name: 'Kore',
    tone: 'Clear & Measured',
    description: 'Balanced studio anchor cadence ideal for research & news.',
  },
  {
    id: 'Charon',
    name: 'Charon',
    tone: 'Warm & Authoritative',
    description: 'Deep, grounded delivery suited for long-form essays.',
  },
  {
    id: 'Puck',
    name: 'Puck',
    tone: 'Crisp & Energetic',
    description: 'Upbeat conversational pacing for morning commutes.',
  },
  {
    id: 'Fenrir',
    name: 'Fenrir',
    tone: 'Focused & Direct',
    description: 'Steady analytical tone for technical notes and memos.',
  },
  {
    id: 'Zephyr',
    name: 'Zephyr',
    tone: 'Calm & Editorial',
    description: 'Light, unhurried phrasing for reflective reading.',
  },
];
