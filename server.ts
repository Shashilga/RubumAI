import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from './src/lib/firebase-admin.ts';
import { extractOfficeXmlText } from './src/lib/docParser.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  deleteUserBriefing,
  listUserBriefings,
  listUserMusicClips,
  listUserResearchRuns,
  saveMusicClip,
  saveResearchRun,
  upsertUserBriefing,
} from './src/db/queries.ts';
import { cosineSimilarity } from './src/utils/briefingMath.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_VOICES = new Set(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);
const ALLOWED_FORMATS = new Set(['digest', 'verbatim', 'podcast']);

const DOC_MIME_MAP: Record<string, 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'txt'> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/plain': 'txt',
  'text/markdown': 'txt',
};

const EXT_TO_KIND: Record<string, 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'txt'> = {
  '.pdf': 'pdf',
  '.docx': 'docx',
  '.xlsx': 'xlsx',
  '.pptx': 'pptx',
  '.txt': 'txt',
  '.md': 'txt',
};

const MULTIMODAL_QUERY_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/ogg',
  'audio/mp4',
  'audio/webm',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

const uploadDoc = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
});

const uploadSearchMedia = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Dedicated v1beta client for Gemini 3.8 TTS
const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Dedicated v1beta client for Decisions API (gemini-decision-1)
const decisionsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

async function getOptionalUser(req: express.Request): Promise<DecodedIdToken | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) return null;
  try {
    return await adminAuth.verifyIdToken(token);
  } catch {
    return null;
  }
}

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

function estimateSpeechSeconds(text: string, wpm = 155): number {
  const words = countWords(text);
  if (words === 0) return 0;
  return Math.max(8, Math.round((words / wpm) * 60));
}

function cleanTextForNarration(rawText: string): string {
  return rawText
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_`~>]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function deriveTitle(rawText: string, explicitTitle?: string): string {
  const custom = typeof explicitTitle === 'string' ? explicitTitle.trim() : '';
  if (custom) return custom.slice(0, 140);
  const firstLine = rawText
    .split(/\r?\n/)
    .map((line) => line.replace(/^#+\s*/, '').trim())
    .find((line) => line.length >= 4);
  if (!firstLine) return 'Commute Audio Briefing';
  return firstLine.length > 72 ? `${firstLine.slice(0, 69).trim()}…` : firstLine;
}

function splitVerbatimChapters(rawText: string, explicitTitle?: string) {
  const cleaned = cleanTextForNarration(rawText);
  const paragraphs = cleaned
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let current = '';
  let currentWords = 0;

  for (const para of paragraphs) {
    const words = countWords(para);
    if (currentWords > 0 && currentWords + words > 220) {
      chunks.push(current.trim());
      current = para;
      currentWords = words;
    } else {
      current = current ? `${current}\n\n${para}` : para;
      currentWords += words;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  const finalChunks = chunks.length > 0 ? chunks : [cleaned];

  const firstSentence = cleaned.split(/(?<=[.!?])\s+/)[0] || cleaned.slice(0, 150);
  const summary = firstSentence.length > 180 ? `${firstSentence.slice(0, 177).trim()}…` : firstSentence;

  return {
    title: deriveTitle(rawText, explicitTitle),
    summary,
    sourceCategory: 'Full Read',
    chapters: finalChunks.slice(0, 20).map((text, idx) => ({
      id: `ch-${Date.now()}-${idx + 1}`,
      title: finalChunks.length === 1 ? 'Full Narration' : `Part ${idx + 1}`,
      narrationText: text,
      estimatedSeconds: estimateSpeechSeconds(text),
    })),
  };
}

function formatGeminiError(err: unknown, paidHint = false): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || !process.env.GEMINI_API_KEY) {
    return {
      status: 403,
      message: paidHint
        ? 'This model requires a billing-enabled Gemini API key. Check your key in Settings > Secrets.'
        : 'Gemini API key is missing or invalid. Check your key in Settings > Secrets.',
    };
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return {
      status: 429,
      message: paidHint
        ? 'Rate limit or free-tier quota reached. Select a billing-enabled API key in Settings > Secrets to run this model.'
        : 'Gemini API rate limit reached. Please wait a moment and try again.',
    };
  }
  return {
    status: 502,
    message: msg || 'Failed to complete Gemini request.',
  };
}

async function createServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Transform pasted long-form article or research notes into narrated chapters
  app.post('/api/briefing', async (req, res) => {
    try {
      const { rawText, title, format } = req.body ?? {};
      if (typeof rawText !== 'string' || rawText.trim().length < 40) {
        res.status(400).json({
          error: 'Please paste at least 40 characters of article text or research notes.',
        });
        return;
      }
      if (rawText.length > 80000) {
        res.status(400).json({
          error: 'Article exceeds 80,000 characters. Please split it into shorter briefings.',
        });
        return;
      }

      const mode = format === 'verbatim' || format === 'podcast' ? format : 'digest';

      if (mode === 'verbatim') {
        const verbatim = splitVerbatimChapters(rawText, title);
        res.json({
          ...verbatim,
          sourceWordCount: countWords(rawText),
        });
        return;
      }

      if (!process.env.GEMINI_API_KEY) {
        res.status(403).json({
          error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
        });
        return;
      }

      if (mode === 'podcast') {
        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: [
            'Turn the following source material into a crisp, natural two-host commute audio briefing between Alex (host) and Sam (analyst).',
            title ? `Preferred title: ${title}` : '',
            `Source text:\n${rawText.slice(0, 32000)}`,
          ]
            .filter(Boolean)
            .join('\n\n'),
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            systemInstruction:
              'You are an audio producer adapting articles and research notes for commuters. Produce 2 to 4 concise chapters. In each chapter, write 4 to 6 natural spoken turns alternating between Alex and Sam. Avoid markdown, URLs, or bullet lists. Spell out abbreviations naturally for speech. Occasionally use light conversational cues like |yeah| or |mhm| where natural.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                summary: { type: Type.STRING },
                sourceCategory: { type: Type.STRING },
                chapters: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      title: { type: Type.STRING },
                      dialogue: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            speaker: { type: Type.STRING },
                            text: { type: Type.STRING },
                          },
                          required: ['speaker', 'text'],
                        },
                      },
                    },
                    required: ['title', 'dialogue'],
                  },
                },
              },
              required: ['title', 'summary', 'sourceCategory', 'chapters'],
            },
          },
        });

        const parsed = JSON.parse((response.text ?? '{}').trim()) as {
          title?: string;
          summary?: string;
          sourceCategory?: string;
          chapters?: Array<{
            title?: string;
            dialogue?: Array<{ speaker?: string; text?: string }>;
          }>;
        };

        const rawChapters = Array.isArray(parsed.chapters) ? parsed.chapters : [];
        const chapters = rawChapters
          .filter((ch) => Array.isArray(ch.dialogue) && ch.dialogue.length > 0)
          .slice(0, 20)
          .map((ch, idx) => {
            const dialogue = (ch.dialogue ?? [])
              .map((turn, tIdx) => ({
                speaker: (turn.speaker === 'Sam' || (turn.speaker !== 'Alex' && tIdx % 2 === 1)
                  ? 'Sam'
                  : 'Alex') as 'Alex' | 'Sam',
                text: String(turn.text ?? '').trim(),
              }))
              .filter((turn) => turn.text.length > 0);

            const narrationText = dialogue.map((d) => `${d.speaker}: ${d.text}`).join(' ');
            return {
              id: `ch-${Date.now()}-${idx + 1}`,
              title: ch.title?.trim() || `Chapter ${idx + 1}`,
              narrationText,
              dialogue,
              estimatedSeconds: estimateSpeechSeconds(narrationText),
            };
          });

        if (chapters.length === 0) {
          throw new Error('Could not structure podcast chapters from the provided text.');
        }

        res.json({
          title: deriveTitle(rawText, title || parsed.title),
          summary: parsed.summary?.trim() || 'Two-host audio briefing prepared for your commute.',
          sourceCategory: parsed.sourceCategory?.trim() || 'Commute Dialogue',
          sourceWordCount: countWords(rawText),
          chapters,
        });
        return;
      }

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: [
          'Transform the following article or research notes into a natural-sounding narrated audio briefing for a commuter.',
          title ? `Preferred title: ${title}` : '',
          `Source text:\n${rawText.slice(0, 32000)}`,
        ]
          .filter(Boolean)
          .join('\n\n'),
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction:
            'You are an editorial audio producer creating spoken briefings for busy commuters. Output 2 to 5 coherent chapters. Write each chapter as smooth, engaging spoken prose—no bullet points, no markdown, no raw URLs, and clear verbal transitions between key insights. Keep each chapter around 80 to 160 words so each audio segment loads quickly and plays seamlessly.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              summary: { type: Type.STRING },
              sourceCategory: { type: Type.STRING },
              chapters: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    narrationText: { type: Type.STRING },
                  },
                  required: ['title', 'narrationText'],
                },
              },
            },
            required: ['title', 'summary', 'sourceCategory', 'chapters'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        title?: string;
        summary?: string;
        sourceCategory?: string;
        chapters?: Array<{ title?: string; narrationText?: string }>;
      };

      const rawChapters = Array.isArray(parsed.chapters) ? parsed.chapters : [];
      const chapters = rawChapters
        .filter((ch) => typeof ch.narrationText === 'string' && ch.narrationText.trim().length > 0)
        .slice(0, 20)
        .map((ch, idx) => {
          const narrationText = cleanTextForNarration(ch.narrationText ?? '');
          return {
            id: `ch-${Date.now()}-${idx + 1}`,
            title: ch.title?.trim() || `Chapter ${idx + 1}`,
            narrationText,
            estimatedSeconds: estimateSpeechSeconds(narrationText),
          };
        });

      if (chapters.length === 0) {
        throw new Error('Could not generate briefing chapters from the provided text.');
      }

      res.json({
        title: deriveTitle(rawText, title || parsed.title),
        summary: parsed.summary?.trim() || 'Narrated audio briefing prepared for your commute.',
        sourceCategory: parsed.sourceCategory?.trim() || 'Briefing',
        sourceWordCount: countWords(rawText),
        chapters,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Analyze uploaded PDF, DOCX, XLSX, PPTX, or TXT/MD documents via gemini-4-hydrogen
  app.post('/api/analyze-doc', uploadDoc.single('file'), async (req, res) => {
    let uploadedFileName: string | undefined;
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(403).json({ error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
        return;
      }

      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Please select a .pdf, .docx, .xlsx, .pptx, or .txt file to analyze.' });
        return;
      }

      const ext = path.extname(file.originalname).toLowerCase();
      const kind = DOC_MIME_MAP[file.mimetype] ?? EXT_TO_KIND[ext];
      if (!kind) {
        res.status(400).json({
          error: 'Unsupported document type. Accepted formats: PDF, DOCX, XLSX, PPTX, TXT, MD.',
        });
        return;
      }

      const customTitle = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
      const promptText = [
        'Analyze this uploaded document thoroughly.',
        'Return structured JSON with:',
        '- title: concise editorial title',
        '- summary: 2-sentence executive summary',
        '- sourceCategory: short editorial category (e.g. Report, Finance, Policy, Technical)',
        '- keyFacts: 4 to 6 high-signal factual takeaways grounded directly in the document',
        '- extractedContext: concise condensed text extract (up to 6000 characters) preserving key figures, metrics, and findings for follow-up Q&A',
        '- chapters: 2 to 5 spoken audio briefing chapters written in natural prose suitable for commuting listeners (no markdown or bullets)',
        customTitle ? `Preferred title: ${customTitle}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      let contents: unknown;
      let extractedWordCount = 0;

      if (kind === 'docx' || kind === 'xlsx' || kind === 'pptx') {
        const extractedText = extractOfficeXmlText(file.buffer, kind);
        extractedWordCount = countWords(extractedText);
        contents = `${promptText}\n\nDocument (${file.originalname}):\n${extractedText.slice(0, 48000)}`;
      } else if (kind === 'txt') {
        const textContent = file.buffer.toString('utf8');
        extractedWordCount = countWords(textContent);
        contents = `${promptText}\n\nDocument (${file.originalname}):\n${textContent.slice(0, 48000)}`;
      } else {
        // PDF: inlineData up to 10MB, Files API above 10MB
        if (file.size <= 10 * 1024 * 1024) {
          contents = {
            parts: [
              {
                inlineData: {
                  mimeType: 'application/pdf',
                  data: file.buffer.toString('base64'),
                },
              },
              { text: promptText },
            ],
          };
        } else {
          const uploaded = await ai.files.upload({
            file: new Blob([new Uint8Array(file.buffer)], { type: 'application/pdf' }),
            config: {
              mimeType: 'application/pdf',
              displayName: file.originalname.slice(0, 80),
            },
          });
          uploadedFileName = uploaded.name;
          contents = [
            {
              fileData: {
                fileUri: uploaded.uri,
                mimeType: 'application/pdf',
              },
            },
            { text: promptText },
          ];
        }
      }

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: contents as Parameters<typeof ai.models.generateContent>[0]['contents'],
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              summary: { type: Type.STRING },
              sourceCategory: { type: Type.STRING },
              keyFacts: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              extractedContext: { type: Type.STRING },
              chapters: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    narrationText: { type: Type.STRING },
                  },
                  required: ['title', 'narrationText'],
                },
              },
            },
            required: ['title', 'summary', 'sourceCategory', 'keyFacts', 'extractedContext', 'chapters'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        title?: string;
        summary?: string;
        sourceCategory?: string;
        keyFacts?: string[];
        extractedContext?: string;
        chapters?: Array<{ title?: string; narrationText?: string }>;
      };

      const chapters = (parsed.chapters ?? [])
        .filter((ch) => typeof ch.narrationText === 'string' && ch.narrationText.trim().length > 0)
        .slice(0, 20)
        .map((ch, idx) => {
          const narrationText = cleanTextForNarration(ch.narrationText ?? '');
          return {
            id: `doc-ch-${Date.now()}-${idx + 1}`,
            title: ch.title?.trim() || `Section ${idx + 1}`,
            narrationText,
            estimatedSeconds: estimateSpeechSeconds(narrationText),
          };
        });

      if (chapters.length === 0) {
        throw new Error('Could not extract spoken chapters from this document.');
      }

      const fallbackWordCount =
        extractedWordCount ||
        countWords(parsed.extractedContext ?? chapters.map((c) => c.narrationText).join(' '));

      res.json({
        title: (customTitle || parsed.title || file.originalname).slice(0, 140),
        summary: (parsed.summary || 'Document analyzed and prepared for commute audio playback.').slice(0, 900),
        sourceCategory: (parsed.sourceCategory || 'Document').slice(0, 60),
        sourceWordCount: fallbackWordCount,
        keyFacts: (parsed.keyFacts ?? []).slice(0, 8),
        extractedContext: (parsed.extractedContext ?? '').slice(0, 12000),
        chapters,
        fileName: file.originalname,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    } finally {
      if (uploadedFileName) {
        ai.files.delete({ name: uploadedFileName }).catch(() => {});
      }
    }
  });

  // Grounded Q&A against analyzed document context
  app.post('/api/ask-doc', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(403).json({ error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
        return;
      }
      const { question, contextText, title } = req.body ?? {};
      if (typeof question !== 'string' || question.trim().length < 3) {
        res.status(400).json({ error: 'Please enter a specific question about the document.' });
        return;
      }
      if (typeof contextText !== 'string' || contextText.trim().length < 20) {
        res.status(400).json({ error: 'Document context is missing. Please analyze a document first.' });
        return;
      }

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: [
          `Document title: ${typeof title === 'string' ? title.slice(0, 140) : 'Uploaded Document'}`,
          `Document extract:\n${contextText.slice(0, 24000)}`,
          `Question: ${question.trim().slice(0, 1000)}`,
        ].join('\n\n'),
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction:
            'Answer strictly using the provided document extract. Be concise, factual, and clear enough to read aloud. If the answer is not in the document extract, state that clearly.',
        },
      });

      res.json({ answer: (response.text ?? '').trim() || 'No answer returned.' });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Autonomous Deep Research (deep-research-preview-04-2026)
  app.post('/api/research', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(403).json({ error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
        return;
      }
      const { topic, focus } = req.body ?? {};
      if (typeof topic !== 'string' || topic.trim().length < 8) {
        res.status(400).json({ error: 'Please enter a research topic of at least 8 characters.' });
        return;
      }

      const prompt = [
        `Research topic: ${topic.trim().slice(0, 1200)}`,
        typeof focus === 'string' && focus.trim()
          ? `Focus guidelines: ${focus.trim().slice(0, 600)}`
          : '',
        'Structure the final report clearly with cited findings, key metrics, and an executive summary suitable for turning into a spoken audio briefing.',
      ]
        .filter(Boolean)
        .join('\n\n');

      const interaction = await ai.interactions.create({
        agent: 'deep-research-preview-04-2026',
        input: prompt,
        background: true,
        agent_config: {
          type: 'deep-research',
          thinking_summaries: 'auto',
        },
      });

      const optionalUser = await getOptionalUser(req);
      if (optionalUser && interaction.id) {
        await saveResearchRun(optionalUser.uid, optionalUser.email ?? '', {
          interactionId: interaction.id,
          topic: topic.trim().slice(0, 240),
          status: interaction.status ?? 'in_progress',
        }).catch((err) => console.error('Non-fatal Cloud SQL research save error:', err));
      }

      res.json({
        interactionId: interaction.id,
        status: interaction.status ?? 'in_progress',
      });
    } catch (err) {
      const formatted = formatGeminiError(err, true);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.get('/api/research/:interactionId', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(403).json({ error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
        return;
      }
      const { interactionId } = req.params;
      if (!/^[a-zA-Z0-9_-]{4,180}$/.test(interactionId)) {
        res.status(400).json({ error: 'Invalid interaction identifier.' });
        return;
      }

      const interaction = await ai.interactions.get(interactionId);
      const thoughts: string[] = [];
      let reportMarkdown = '';

      const steps = Array.isArray((interaction as { steps?: unknown[] }).steps)
        ? ((interaction as { steps?: Array<{ type?: string; summary?: Array<{ text?: string }>; content?: Array<{ type?: string; text?: string }> }> }).steps ?? [])
        : [];

      for (const step of steps) {
        if (step.type === 'thought' && Array.isArray(step.summary)) {
          const thoughtText = step.summary
            .map((c) => c.text ?? '')
            .join('')
            .trim();
          if (thoughtText) thoughts.push(thoughtText);
        } else if (step.type === 'model_output' && Array.isArray(step.content)) {
          for (const contentItem of step.content) {
            if (contentItem.type === 'text' && contentItem.text) {
              reportMarkdown += contentItem.text;
            }
          }
        }
      }

      if (interaction.status === 'completed' && reportMarkdown) {
        const optionalUser = await getOptionalUser(req);
        if (optionalUser) {
          await saveResearchRun(optionalUser.uid, optionalUser.email ?? '', {
            interactionId,
            topic: 'Deep Research Brief',
            status: 'completed',
            reportMarkdown: reportMarkdown.slice(0, 60000),
          }).catch((err) => console.error('Non-fatal Cloud SQL research update error:', err));
        }
      }

      res.json({
        interactionId,
        status: interaction.status,
        thoughts,
        reportMarkdown: reportMarkdown || null,
        error: (interaction as { error?: { message?: string } | string }).error ?? null,
      });
    } catch (err) {
      const formatted = formatGeminiError(err, true);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Commute soundbed / intro music via Lyria
  app.post('/api/music', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(403).json({ error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
        return;
      }
      const { prompt, mode } = req.body ?? {};
      if (typeof prompt !== 'string' || prompt.trim().length < 6) {
        res.status(400).json({ error: 'Describe the commute mood, tempo, or instrumentation (min 6 characters).' });
        return;
      }

      const model = mode === 'pro' ? 'lyria-3-pro-preview' : 'lyria-3-clip-preview';
      const stream = await ai.models.generateContentStream({
        model,
        contents: prompt.trim().slice(0, 1200),
      });

      const audioChunks: Buffer[] = [];
      let lyrics = '';
      let mimeType = 'audio/mpeg';

      for await (const chunk of stream) {
        const parts = chunk.candidates?.[0]?.content?.parts;
        if (!parts) continue;
        for (const part of parts) {
          if (part.inlineData?.data) {
            if (audioChunks.length === 0 && part.inlineData.mimeType) {
              mimeType = part.inlineData.mimeType;
            }
            audioChunks.push(Buffer.from(part.inlineData.data, 'base64'));
          }
          if (part.text) {
            lyrics += part.text;
          }
        }
      }

      if (audioChunks.length === 0) {
        throw new Error('No audio stream returned by Lyria.');
      }

      const audioBase64 = Buffer.concat(audioChunks).toString('base64');
      const audioDataUrl = `data:${mimeType};base64,${audioBase64}`;

      const optionalUser = await getOptionalUser(req);
      if (optionalUser) {
        await saveMusicClip(optionalUser.uid, optionalUser.email ?? '', {
          prompt: prompt.trim().slice(0, 500),
          model,
          lyrics: lyrics.trim() || undefined,
        }).catch((err) => console.error('Non-fatal Cloud SQL music save error:', err));
      }

      res.json({
        audioDataUrl,
        lyrics: lyrics.trim() || null,
        model,
      });
    } catch (err) {
      const formatted = formatGeminiError(err, true);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Semantic & multimodal search ranking via gemini-embedding-2
  app.post('/api/search-match', uploadSearchMedia.single('media'), async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(403).json({ error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
        return;
      }

      let queryText = '';
      let rawCandidates: unknown[] = [];

      if (req.is('multipart/form-data')) {
        queryText = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
        try {
          rawCandidates = JSON.parse(String(req.body?.candidates ?? '[]'));
        } catch {
          rawCandidates = [];
        }
      } else {
        queryText = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
        rawCandidates = Array.isArray(req.body?.candidates) ? req.body.candidates : [];
      }

      const mediaFile = req.file;
      if (!queryText && !mediaFile) {
        res.status(400).json({ error: 'Provide a search query or an audio/image reference clip.' });
        return;
      }
      if (mediaFile && !MULTIMODAL_QUERY_MIMES.has(mediaFile.mimetype)) {
        res.status(400).json({ error: 'Reference media must be an MP3, WAV, OGG, M4A, PNG, JPEG, or WebP file.' });
        return;
      }

      const candidates = rawCandidates
        .filter(
          (item): item is { id: string; text: string } =>
            Boolean(item) &&
            typeof (item as { id?: unknown }).id === 'string' &&
            typeof (item as { text?: unknown }).text === 'string'
        )
        .slice(0, 25);

      if (candidates.length === 0) {
        res.json({ matches: [] });
        return;
      }

      const queryParts: Array<string | { inlineData: { data: string; mimeType: string } }> = [];
      if (queryText) queryParts.push(queryText.slice(0, 1500));
      if (mediaFile) {
        queryParts.push({
          inlineData: {
            data: mediaFile.buffer.toString('base64'),
            mimeType: mediaFile.mimetype,
          },
        });
      }

      const queryEmbedRes = await ai.models.embedContent({
        model: 'gemini-embedding-2',
        contents: queryParts.length === 1 && typeof queryParts[0] === 'string' ? queryParts[0] : queryParts,
      });

      const queryVector = queryEmbedRes.embeddings?.[0]?.values;
      if (!Array.isArray(queryVector) || queryVector.length === 0) {
        throw new Error('Failed to generate query embedding.');
      }

      const candidateVectors = await Promise.all(
        candidates.map(async (c) => {
          const emb = await ai.models.embedContent({
            model: 'gemini-embedding-2',
            contents: c.text.slice(0, 3000),
          });
          return {
            id: c.id,
            values: emb.embeddings?.[0]?.values ?? [],
          };
        })
      );

      const matches = candidateVectors
        .map((cv) => ({
          id: cv.id,
          similarity: Math.max(0, Math.min(1, cosineSimilarity(queryVector, cv.values))),
        }))
        .sort((a, b) => b.similarity - a.similarity);

      res.json({ matches });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Calibrated playlist triage, categorization, and rubric scoring via gemini-decision-1
  app.post('/api/triage', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(403).json({ error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
        return;
      }

      const rawItems: unknown[] = Array.isArray(req.body?.items) ? req.body.items : [];
      const items = rawItems
        .filter(
          (item): item is { id: string; title: string; summary: string; sourceCategory?: string; sourceWordCount?: number } =>
            Boolean(item) &&
            typeof (item as { id?: unknown }).id === 'string' &&
            typeof (item as { title?: unknown }).title === 'string' &&
            typeof (item as { summary?: unknown }).summary === 'string'
        )
        .slice(0, 20);

      if (items.length === 0) {
        res.status(400).json({ error: 'Provide at least one briefing item to triage.' });
        return;
      }

      const depthCriteria = [
        'Quick update: light news or surface announcement.',
        'Focused memo: tactical operational brief or single-topic recap.',
        'Deep analysis: strategic thesis, research report, or systems trade-offs.',
        'Foundational study: comprehensive multi-factor research essential for long-term decisions.',
      ];

      const results = await Promise.all(
        items.map(async (item) => {
          const payload = JSON.stringify({
            title: item.title.slice(0, 160),
            summary: item.summary.slice(0, 900),
            category: item.sourceCategory ?? 'General',
            wordCount: item.sourceWordCount ?? 0,
          });

          const decisionRes = await decisionsAi.decisions.create({
            model: 'gemini-decision-1',
            input: [{ type: 'text', text: payload }],
            questions: {
              is_commute_urgent: {
                type: 'noul',
                instructions: 'Should a busy professional listen to this briefing on their very next commute?',
                criteria: {
                  true_description: 'Time-sensitive update, actionable decision memo, or critical strategic briefing.',
                  false_description: 'Evergreen background essay or optional leisure reading that can wait.',
                },
              },
              topic_bucket: {
                type: 'choice',
                instructions: 'Which primary commute briefing bucket fits this item best?',
                criteria: {
                  markets_macro: 'Economics, capital markets, energy prices, or industry forecasts.',
                  engineering_ai: 'Software systems, AI architecture, infrastructure, or technical R&D.',
                  policy_strategy: 'Regulation, urban transit, corporate strategy, or operations.',
                  general_brief: 'Other topics outside the above buckets.',
                },
              },
              depth_score: {
                type: 'score',
                instructions: 'Rate the analytical depth and signal value of this briefing.',
                criteria: depthCriteria,
              },
            },
          });

          const answers = decisionRes.answers;
          if (!answers) {
            throw new Error(
              `Decisions API declined to score item "${item.title}": ${JSON.stringify(decisionRes.prompt_feedback ?? {})}`
            );
          }

          const urgentAns = answers.is_commute_urgent;
          const bucketAns = answers.topic_bucket;
          const depthAns = answers.depth_score;

          const urgentProbability = urgentAns?.type === 'noul' ? urgentAns.noul : 0.5;
          const topicBucket = bucketAns?.type === 'choice' ? bucketAns.choice : 'general_brief';
          const rawScore = depthAns?.type === 'score' ? depthAns.score : 1;
          const normalizedScore = Math.max(0, Math.min(1, rawScore / (depthCriteria.length - 1)));

          return {
            id: item.id,
            isUrgent: urgentProbability >= 0.55,
            urgentProbability,
            topicBucket,
            depthScore: rawScore,
            normalizedScore,
          };
        })
      );

      res.json({ results });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Synthesize natural-sounding WAV audio via Gemini TTS
  app.post('/api/tts', async (req, res) => {
    try {
      const { text, voice, format, dialogue } = req.body ?? {};
      if (!process.env.GEMINI_API_KEY) {
        res.status(403).json({
          error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
        });
        return;
      }

      const selectedVoice = typeof voice === 'string' && ALLOWED_VOICES.has(voice) ? voice : 'Kore';

      if (format === 'podcast' && Array.isArray(dialogue) && dialogue.length >= 2) {
        const parts = dialogue
          .filter((turn) => turn && typeof turn.text === 'string' && turn.text.trim().length > 0)
          .slice(0, 12)
          .map((turn, idx) => {
            const speaker = turn.speaker === 'Sam' || (turn.speaker !== 'Alex' && idx % 2 === 1) ? 'Sam' : 'Alex';
            return {
              text: `${speaker}: ${turn.text.trim()}`,
              speechMetadata: {
                speaker,
                style:
                  speaker === 'Alex'
                    ? 'Warm, articulate commute briefing host'
                    : 'Curious, insightful research analyst co-host',
              },
            };
          });

        if (parts.length < 2) {
          res.status(400).json({ error: 'Dialogue mode requires at least two spoken turns.' });
          return;
        }

        const primaryVoice = selectedVoice === 'Kore' ? 'Puck' : selectedVoice;
        const secondaryVoice = primaryVoice === 'Kore' ? 'Zephyr' : 'Kore';

        const response = await ttsAi.models.generateContent({
          model: 'gemini-3.8-flash-tts',
          contents: [{ role: 'user', parts }],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              multiSpeakerVoiceConfig: {
                speakerVoiceConfigs: [
                  {
                    speaker: 'Alex',
                    voiceConfig: { prebuiltVoiceConfig: { voiceName: primaryVoice } },
                  },
                  {
                    speaker: 'Sam',
                    voiceConfig: { prebuiltVoiceConfig: { voiceName: secondaryVoice } },
                  },
                ],
              },
            },
          },
        });

        const audioBase64 = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        if (!audioBase64) {
          throw new Error('No audio data returned by Gemini TTS.');
        }
        res.json({ audioBase64, mimeType: 'audio/wav' });
        return;
      }

      if (typeof text !== 'string' || text.trim().length === 0) {
        res.status(400).json({ error: 'Narration text is required for speech synthesis.' });
        return;
      }

      const stylePrompt =
        format === 'verbatim'
          ? 'Clear, natural audiobook narrator with steady pacing and crisp diction'
          : 'Warm, engaging broadcast journalist delivering an insightful morning commute briefing';

      const response = await ttsAi.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: text.trim().slice(0, 6000),
                speechMetadata: { style: stylePrompt },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: selectedVoice } },
          },
        },
      });

      const audioBase64 = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!audioBase64) {
        throw new Error('No audio data returned by Gemini TTS.');
      }

      res.json({ audioBase64, mimeType: 'audio/wav' });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Cloud SQL authenticated endpoints (Firebase ID token verified via requireAuth)
  app.get('/api/sql/briefings', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const rows = await listUserBriefings(uid);
      res.json({ briefings: rows });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load SQL briefings.' });
    }
  });

  app.post('/api/sql/briefings', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? '';
      const {
        clientTrackId,
        title,
        summary,
        sourceCategory,
        format,
        voice,
        sourceWordCount,
        played,
        priorityScore,
        priorityCategory,
      } = req.body ?? {};

      if (
        typeof clientTrackId !== 'string' ||
        !/^[a-zA-Z0-9_-]{1,128}$/.test(clientTrackId) ||
        typeof title !== 'string' ||
        !title.trim() ||
        typeof summary !== 'string' ||
        typeof sourceCategory !== 'string' ||
        !ALLOWED_FORMATS.has(format) ||
        !ALLOWED_VOICES.has(voice)
      ) {
        res.status(400).json({ error: 'Invalid briefing metadata payload.' });
        return;
      }

      const saved = await upsertUserBriefing(uid, email, {
        clientTrackId,
        title: title.trim().slice(0, 160),
        summary: summary.trim().slice(0, 1000),
        sourceCategory: sourceCategory.trim().slice(0, 80),
        format,
        voice,
        sourceWordCount: Number.isFinite(Number(sourceWordCount)) ? Math.max(0, Math.round(Number(sourceWordCount))) : 0,
        played: Boolean(played),
        priorityScore:
          typeof priorityScore === 'number' && Number.isFinite(priorityScore)
            ? Math.max(0, Math.min(1, priorityScore))
            : undefined,
        priorityCategory:
          typeof priorityCategory === 'string' && priorityCategory.trim()
            ? priorityCategory.trim().slice(0, 80)
            : undefined,
      });

      res.json({ briefing: saved });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to persist briefing in SQL.' });
    }
  });

  app.delete('/api/sql/briefings/:clientTrackId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const { clientTrackId } = req.params;
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(clientTrackId)) {
        res.status(400).json({ error: 'Invalid track identifier.' });
        return;
      }
      await deleteUserBriefing(uid, clientTrackId);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete SQL briefing.' });
    }
  });

  app.get('/api/sql/history', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const [researchRuns, musicClips] = await Promise.all([
        listUserResearchRuns(uid),
        listUserMusicClips(uid),
      ]);
      res.json({ researchRuns, musicClips });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load SQL history.' });
    }
  });

  // Google Drive Workspace integration routes (client passes OAuth access token via Bearer header)
  const extractDriveBearerToken = (req: express.Request): string | null => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token || token.length > 4096) return null;
    return token;
  };

  const isValidDriveFileId = (fileId: string): boolean => /^[a-zA-Z0-9_-]{4,128}$/.test(fileId);

  const escapeDriveQueryTerm = (term: string): string =>
    term
      .replace(/[\r\n\t\0]/g, ' ')
      .replace(/\\/g, '\\\\')
      .replace(/'/g, "\\'")
      .trim();

  const MAX_DRIVE_IMPORT_BYTES = 20 * 1024 * 1024;

  app.get('/api/drive/files', async (req, res) => {
    try {
      const token = extractDriveBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Connect Google Drive to browse your files.' });
        return;
      }

      const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
      const escapedQuery = rawQuery ? escapeDriveQueryTerm(rawQuery) : '';
      const driveFilter = escapedQuery
        ? `trashed = false and mimeType != 'application/vnd.google-apps.folder' and name contains '${escapedQuery}'`
        : `trashed = false and mimeType != 'application/vnd.google-apps.folder'`;

      const url = new URL('https://www.googleapis.com/drive/v3/files');
      url.searchParams.set('pageSize', '25');
      url.searchParams.set('orderBy', 'modifiedTime desc');
      url.searchParams.set('fields', 'files(id,name,mimeType,modifiedTime,size,webViewLink)');
      url.searchParams.set('q', driveFilter);

      const driveRes = await fetch(url.toString(), {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (driveRes.status === 401 || driveRes.status === 403) {
        res.status(401).json({
          error: 'Google Drive session expired or missing permissions. Please reconnect Google Drive.',
        });
        return;
      }

      const payload = (await driveRes.json().catch(() => ({}))) as {
        files?: Array<{
          id: string;
          name: string;
          mimeType: string;
          modifiedTime?: string;
          size?: string;
          webViewLink?: string;
        }>;
        error?: { message?: string };
      };

      if (!driveRes.ok) {
        res.status(driveRes.status).json({
          error: payload.error?.message || 'Could not list Google Drive files.',
        });
        return;
      }

      res.json({ files: payload.files ?? [] });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list Drive files.' });
    }
  });

  app.post('/api/drive/import', async (req, res) => {
    let uploadedFileName: string | undefined;
    try {
      const token = extractDriveBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Connect Google Drive to import files.' });
        return;
      }
      if (!process.env.GEMINI_API_KEY) {
        res.status(403).json({ error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
        return;
      }

      const { fileId, title: customTitleRaw } = req.body ?? {};
      if (typeof fileId !== 'string' || !isValidDriveFileId(fileId)) {
        res.status(400).json({ error: 'Invalid Google Drive file identifier.' });
        return;
      }
      const customTitle = typeof customTitleRaw === 'string' ? customTitleRaw.trim().slice(0, 140) : '';

      const metaRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${fileId}?fields=id,name,mimeType,size`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (metaRes.status === 401 || metaRes.status === 403) {
        res.status(401).json({
          error: 'Google Drive authorization expired or access denied. Please reconnect Google Drive.',
        });
        return;
      }
      if (!metaRes.ok) {
        res.status(metaRes.status).json({ error: 'Could not read Google Drive file metadata.' });
        return;
      }

      const meta = (await metaRes.json()) as {
        id: string;
        name: string;
        mimeType: string;
        size?: string;
      };
      if (meta.size && Number(meta.size) > MAX_DRIVE_IMPORT_BYTES) {
        res.status(413).json({ error: 'Drive file exceeds the 20 MB import limit.' });
        return;
      }

      const promptText = [
        'Analyze this Google Drive document thoroughly.',
        'Return structured JSON with:',
        '- title: concise editorial title',
        '- summary: 2-sentence executive summary',
        '- sourceCategory: short editorial category (e.g. Report, Finance, Policy, Technical)',
        '- keyFacts: 4 to 6 high-signal factual takeaways grounded directly in the document',
        '- extractedContext: concise condensed text extract (up to 6000 characters) preserving key figures, metrics, and findings for follow-up Q&A',
        '- chapters: 2 to 5 spoken audio briefing chapters written in natural prose suitable for commuting listeners (no markdown or bullets)',
        customTitle ? `Preferred title: ${customTitle}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      let contents: unknown;
      let extractedWordCount = 0;
      const ext = path.extname(meta.name || '').toLowerCase();

      if (
        meta.mimeType === 'application/vnd.google-apps.document' ||
        meta.mimeType === 'application/vnd.google-apps.presentation' ||
        meta.mimeType === 'application/vnd.google-apps.spreadsheet'
      ) {
        const exportMime =
          meta.mimeType === 'application/vnd.google-apps.spreadsheet' ? 'text/csv' : 'text/plain';
        const exportRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${fileId}/export?mimeType=${encodeURIComponent(exportMime)}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (exportRes.status === 401 || exportRes.status === 403) {
          res.status(401).json({ error: 'Google Drive session expired. Please reconnect Google Drive.' });
          return;
        }
        if (!exportRes.ok) {
          res.status(exportRes.status).json({ error: 'Could not export Google Workspace document.' });
          return;
        }
        const textContent = await exportRes.text();
        if (!textContent.trim()) {
          res.status(400).json({ error: 'This Google Drive document appears to be empty.' });
          return;
        }
        extractedWordCount = countWords(textContent);
        contents = `${promptText}\n\nDocument (${meta.name}):\n${textContent.slice(0, 48000)}`;
      } else {
        const officeKind =
          DOC_MIME_MAP[meta.mimeType] ??
          EXT_TO_KIND[ext] ??
          (meta.mimeType === 'text/csv' || ext === '.csv' ? 'txt' : undefined);

        if (!officeKind) {
          res.status(400).json({
            error:
              'Unsupported Google Drive file type. Select a Google Doc, Sheet, Slide, PDF, DOCX, XLSX, PPTX, TXT, or MD file.',
          });
          return;
        }

        const mediaRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (mediaRes.status === 401 || mediaRes.status === 403) {
          res.status(401).json({ error: 'Google Drive session expired. Please reconnect Google Drive.' });
          return;
        }
        if (!mediaRes.ok) {
          res.status(mediaRes.status).json({ error: 'Could not download file contents from Google Drive.' });
          return;
        }

        const arrayBuf = await mediaRes.arrayBuffer();
        const fileBuffer = Buffer.from(arrayBuf);
        if (fileBuffer.length > MAX_DRIVE_IMPORT_BYTES) {
          res.status(413).json({ error: 'Drive file exceeds the 20 MB import limit.' });
          return;
        }

        if (officeKind === 'docx' || officeKind === 'xlsx' || officeKind === 'pptx') {
          const extractedText = extractOfficeXmlText(fileBuffer, officeKind);
          extractedWordCount = countWords(extractedText);
          contents = `${promptText}\n\nDocument (${meta.name}):\n${extractedText.slice(0, 48000)}`;
        } else if (officeKind === 'txt') {
          const textContent = fileBuffer.toString('utf8');
          extractedWordCount = countWords(textContent);
          contents = `${promptText}\n\nDocument (${meta.name}):\n${textContent.slice(0, 48000)}`;
        } else {
          // PDF
          if (fileBuffer.length <= 10 * 1024 * 1024) {
            contents = {
              parts: [
                {
                  inlineData: {
                    mimeType: 'application/pdf',
                    data: fileBuffer.toString('base64'),
                  },
                },
                { text: promptText },
              ],
            };
          } else {
            const uploaded = await ai.files.upload({
              file: new Blob([new Uint8Array(fileBuffer)], { type: 'application/pdf' }),
              config: {
                mimeType: 'application/pdf',
                displayName: (meta.name || 'drive-document.pdf').slice(0, 80),
              },
            });
            uploadedFileName = uploaded.name;
            contents = [
              {
                fileData: {
                  fileUri: uploaded.uri,
                  mimeType: 'application/pdf',
                },
              },
              { text: promptText },
            ];
          }
        }
      }

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: contents as Parameters<typeof ai.models.generateContent>[0]['contents'],
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              summary: { type: Type.STRING },
              sourceCategory: { type: Type.STRING },
              keyFacts: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              extractedContext: { type: Type.STRING },
              chapters: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    narrationText: { type: Type.STRING },
                  },
                  required: ['title', 'narrationText'],
                },
              },
            },
            required: ['title', 'summary', 'sourceCategory', 'keyFacts', 'extractedContext', 'chapters'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        title?: string;
        summary?: string;
        sourceCategory?: string;
        keyFacts?: string[];
        extractedContext?: string;
        chapters?: Array<{ title?: string; narrationText?: string }>;
      };

      const chapters = (parsed.chapters ?? [])
        .filter((ch) => typeof ch.narrationText === 'string' && ch.narrationText.trim().length > 0)
        .slice(0, 20)
        .map((ch, idx) => {
          const narrationText = cleanTextForNarration(ch.narrationText ?? '');
          return {
            id: `drive-ch-${Date.now()}-${idx + 1}`,
            title: ch.title?.trim() || `Section ${idx + 1}`,
            narrationText,
            estimatedSeconds: estimateSpeechSeconds(narrationText),
          };
        });

      if (chapters.length === 0) {
        throw new Error('Could not extract spoken chapters from this Google Drive file.');
      }

      const fallbackWordCount =
        extractedWordCount ||
        countWords(parsed.extractedContext ?? chapters.map((c) => c.narrationText).join(' '));

      res.json({
        title: (customTitle || parsed.title || meta.name).slice(0, 140),
        summary: (parsed.summary || 'Google Drive document analyzed for commute audio playback.').slice(0, 900),
        sourceCategory: (parsed.sourceCategory || 'Google Drive').slice(0, 60),
        sourceWordCount: fallbackWordCount,
        keyFacts: (parsed.keyFacts ?? []).slice(0, 8),
        extractedContext: (parsed.extractedContext ?? '').slice(0, 12000),
        chapters,
        fileName: meta.name,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    } finally {
      if (uploadedFileName) {
        ai.files.delete({ name: uploadedFileName }).catch(() => {});
      }
    }
  });

  app.post('/api/drive/save-briefing', async (req, res) => {
    try {
      const token = extractDriveBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Connect Google Drive to save briefings.' });
        return;
      }

      const { title, summary, chapters, format } = req.body ?? {};
      if (
        typeof title !== 'string' ||
        !title.trim() ||
        !Array.isArray(chapters) ||
        chapters.length === 0
      ) {
        res.status(400).json({ error: 'Briefing title and chapters are required to save to Drive.' });
        return;
      }

      const safeTitle = title.trim().slice(0, 140);
      const safeSummary = typeof summary === 'string' ? summary.trim().slice(0, 1000) : '';
      const safeFormat = typeof format === 'string' ? format.trim().slice(0, 40) : 'digest';

      const scriptLines: string[] = [
        safeTitle,
        `Format: ${safeFormat} | Generated by Rubum AI`,
        '',
        ...(safeSummary ? ['Executive Summary:', safeSummary, ''] : []),
      ];

      chapters.slice(0, 25).forEach((ch: { title?: unknown; narrationText?: unknown; dialogue?: unknown }, idx: number) => {
        const chTitle = typeof ch?.title === 'string' && ch.title.trim() ? ch.title.trim() : `Chapter ${idx + 1}`;
        scriptLines.push(`Chapter ${idx + 1}: ${chTitle}`);
        if (Array.isArray(ch?.dialogue) && ch.dialogue.length > 0) {
          ch.dialogue.forEach((line: { speaker?: unknown; text?: unknown }) => {
            if (typeof line?.text === 'string' && line.text.trim()) {
              const speaker = line.speaker === 'Sam' ? 'Sam' : 'Alex';
              scriptLines.push(`${speaker}: ${line.text.trim()}`);
            }
          });
        } else if (typeof ch?.narrationText === 'string' && ch.narrationText.trim()) {
          scriptLines.push(ch.narrationText.trim());
        }
        scriptLines.push('');
      });

      const boundary = `rubum_drive_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      const metadataPart = JSON.stringify({
        name: `${safeTitle} — Rubum AI Briefing`,
        mimeType: 'application/vnd.google-apps.document',
      });
      const bodyPayload = [
        `--${boundary}`,
        'Content-Type: application/json; charset=UTF-8',
        '',
        metadataPart,
        `--${boundary}`,
        'Content-Type: text/plain; charset=UTF-8',
        '',
        scriptLines.join('\n'),
        `--${boundary}--`,
      ].join('\r\n');

      const uploadRes = await fetch(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': `multipart/related; boundary=${boundary}`,
          },
          body: bodyPayload,
        }
      );

      if (uploadRes.status === 401 || uploadRes.status === 403) {
        res.status(401).json({
          error: 'Google Drive session expired or missing write permissions. Please reconnect Google Drive.',
        });
        return;
      }

      const uploaded = (await uploadRes.json().catch(() => ({}))) as {
        id?: string;
        name?: string;
        webViewLink?: string;
        error?: { message?: string };
      };

      if (!uploadRes.ok || !uploaded.id) {
        res.status(uploadRes.status || 500).json({
          error: uploaded.error?.message || 'Could not save briefing script to Google Drive.',
        });
        return;
      }

      res.json({ file: uploaded });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save briefing to Drive.' });
    }
  });

  app.delete('/api/drive/files/:fileId', async (req, res) => {
    try {
      const token = extractDriveBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Connect Google Drive to manage files.' });
        return;
      }
      const { fileId } = req.params;
      if (!isValidDriveFileId(fileId)) {
        res.status(400).json({ error: 'Invalid Google Drive file identifier.' });
        return;
      }

      const delRes = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });

      if (delRes.status === 401 || delRes.status === 403) {
        res.status(401).json({
          error: 'Google Drive session expired or missing permissions. Please reconnect Google Drive.',
        });
        return;
      }

      if (!delRes.ok && delRes.status !== 204) {
        const errPayload = (await delRes.json().catch(() => ({}))) as { error?: { message?: string } };
        res.status(delRes.status).json({
          error: errPayload.error?.message || 'Could not delete Google Drive file.',
        });
        return;
      }

      res.json({ ok: true, fileId });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete Drive file.' });
    }
  });

  // Google Calendar Workspace integration routes
  const isValidCalendarEventId = (eventId: string): boolean => /^[a-zA-Z0-9_-]{4,256}$/.test(eventId);

  app.get('/api/calendar/events', async (req, res) => {
    try {
      const token = extractDriveBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Connect Google Calendar to view your upcoming schedule.' });
        return;
      }

      const rawDays = Number(req.query.days);
      const days = Number.isFinite(rawDays) ? Math.max(1, Math.min(30, Math.round(rawDays))) : 7;
      const searchQ = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';

      const now = new Date();
      const endWindow = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);

      const url = new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events');
      url.searchParams.set('singleEvents', 'true');
      url.searchParams.set('orderBy', 'startTime');
      url.searchParams.set('maxResults', '25');
      url.searchParams.set('timeMin', now.toISOString());
      url.searchParams.set('timeMax', endWindow.toISOString());
      if (searchQ) {
        url.searchParams.set('q', searchQ);
      }

      const calRes = await fetch(url.toString(), {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (calRes.status === 401 || calRes.status === 403) {
        res.status(401).json({
          error: 'Google Calendar session expired or missing permissions. Please reconnect Google Calendar.',
        });
        return;
      }

      const payload = (await calRes.json().catch(() => ({}))) as {
        items?: Array<{
          id: string;
          summary?: string;
          description?: string;
          location?: string;
          htmlLink?: string;
          start?: { dateTime?: string; date?: string; timeZone?: string };
          end?: { dateTime?: string; date?: string; timeZone?: string };
          attendees?: Array<{ email?: string; displayName?: string; responseStatus?: string }>;
        }>;
        timeZone?: string;
        error?: { message?: string };
      };

      if (!calRes.ok) {
        res.status(calRes.status).json({
          error: payload.error?.message || 'Could not load Google Calendar events.',
        });
        return;
      }

      const events = (payload.items ?? []).map((ev) => ({
        id: ev.id,
        summary: ev.summary?.trim() || 'Untitled Event',
        description: ev.description,
        location: ev.location,
        htmlLink: ev.htmlLink,
        start: ev.start ?? {},
        end: ev.end ?? {},
        attendees: ev.attendees,
      }));

      res.json({ events, timeZone: payload.timeZone ?? null });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to fetch Calendar events.' });
    }
  });

  app.post('/api/calendar/briefing', async (req, res) => {
    try {
      const token = extractDriveBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Connect Google Calendar to generate a schedule briefing.' });
        return;
      }
      if (!process.env.GEMINI_API_KEY) {
        res.status(403).json({ error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
        return;
      }

      const { events: rawEvents, title: customTitleRaw, focus } = req.body ?? {};
      if (!Array.isArray(rawEvents) || rawEvents.length === 0) {
        res.status(400).json({ error: 'Select at least one calendar event to turn into a commute briefing.' });
        return;
      }

      const sanitizedEvents = rawEvents.slice(0, 15).map((ev: Record<string, unknown>, idx: number) => {
        const startObj = (ev?.start as Record<string, unknown> | undefined) ?? {};
        const endObj = (ev?.end as Record<string, unknown> | undefined) ?? {};
        const attendeesRaw = Array.isArray(ev?.attendees) ? ev.attendees : [];
        const attendeeNames = attendeesRaw
          .slice(0, 10)
          .map((a: Record<string, unknown>) =>
            typeof a?.displayName === 'string' && a.displayName.trim()
              ? a.displayName.trim()
              : typeof a?.email === 'string'
                ? a.email.trim()
                : ''
          )
          .filter(Boolean);

        return {
          index: idx + 1,
          summary: typeof ev?.summary === 'string' ? ev.summary.trim().slice(0, 180) : `Meeting ${idx + 1}`,
          start: String(startObj.dateTime || startObj.date || 'Scheduled'),
          end: String(endObj.dateTime || endObj.date || ''),
          location: typeof ev?.location === 'string' ? ev.location.trim().slice(0, 200) : '',
          description: typeof ev?.description === 'string' ? ev.description.trim().slice(0, 1800) : '',
          attendees: attendeeNames,
        };
      });

      const agendaText = sanitizedEvents
        .map(
          (ev) =>
            `Event ${ev.index}: ${ev.summary}\nTime: ${ev.start}${ev.end ? ` to ${ev.end}` : ''}${
              ev.location ? `\nLocation: ${ev.location}` : ''
            }${ev.attendees.length ? `\nParticipants: ${ev.attendees.join(', ')}` : ''}${
              ev.description ? `\nNotes:\n${ev.description}` : ''
            }`
        )
        .join('\n\n---\n\n');

      const customTitle = typeof customTitleRaw === 'string' ? customTitleRaw.trim().slice(0, 140) : '';
      const focusNote = typeof focus === 'string' ? focus.trim().slice(0, 300) : '';

      const prompt = [
        'Transform these upcoming Google Calendar events into a crisp, practical spoken commute prep briefing.',
        'Help the listener walk into each meeting prepared: cover timing, key objectives from notes, people attending, and smart questions or decisions to anticipate.',
        'Write natural spoken prose with zero markdown, bullets, or URLs.',
        customTitle ? `Preferred briefing title: ${customTitle}` : '',
        focusNote ? `Listener focus: ${focusNote}` : '',
        `Upcoming Schedule:\n${agendaText}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              summary: { type: Type.STRING },
              sourceCategory: { type: Type.STRING },
              chapters: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    narrationText: { type: Type.STRING },
                  },
                  required: ['title', 'narrationText'],
                },
              },
            },
            required: ['title', 'summary', 'sourceCategory', 'chapters'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        title?: string;
        summary?: string;
        sourceCategory?: string;
        chapters?: Array<{ title?: string; narrationText?: string }>;
      };

      const chapters = (parsed.chapters ?? [])
        .filter((ch) => typeof ch.narrationText === 'string' && ch.narrationText.trim().length > 0)
        .slice(0, 15)
        .map((ch, idx) => {
          const narrationText = cleanTextForNarration(ch.narrationText ?? '');
          return {
            id: `cal-ch-${Date.now()}-${idx + 1}`,
            title: ch.title?.trim() || `Meeting Prep ${idx + 1}`,
            narrationText,
            estimatedSeconds: estimateSpeechSeconds(narrationText),
          };
        });

      if (chapters.length === 0) {
        throw new Error('Could not build spoken briefing chapters from these calendar events.');
      }

      res.json({
        title: (customTitle || parsed.title || 'Commute Agenda Briefing').slice(0, 140),
        summary: (parsed.summary || 'Spoken prep briefing for your upcoming schedule.').slice(0, 900),
        sourceCategory: (parsed.sourceCategory || 'Calendar Prep').slice(0, 60),
        sourceWordCount: countWords(agendaText),
        chapters,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/calendar/events', async (req, res) => {
    try {
      const token = extractDriveBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Connect Google Calendar to schedule listening blocks.' });
        return;
      }

      const { summary, description, startIso, endIso } = req.body ?? {};
      if (
        typeof summary !== 'string' ||
        !summary.trim() ||
        typeof startIso !== 'string' ||
        typeof endIso !== 'string'
      ) {
        res.status(400).json({ error: 'Event title, start time, and end time are required.' });
        return;
      }

      const startMs = Date.parse(startIso);
      const endMs = Date.parse(endIso);
      if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
        res.status(400).json({ error: 'End time must be a valid timestamp after the start time.' });
        return;
      }

      const calRes = await fetch(
        'https://www.googleapis.com/calendar/v3/calendars/primary/events',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            summary: summary.trim().slice(0, 180),
            description:
              typeof description === 'string' && description.trim()
                ? description.trim().slice(0, 2000)
                : 'Scheduled commute audio briefing session in Rubum AI.',
            start: { dateTime: new Date(startMs).toISOString() },
            end: { dateTime: new Date(endMs).toISOString() },
          }),
        }
      );

      if (calRes.status === 401 || calRes.status === 403) {
        res.status(401).json({
          error: 'Google Calendar session expired or missing write permissions. Please reconnect Google Calendar.',
        });
        return;
      }

      const created = (await calRes.json().catch(() => ({}))) as {
        id?: string;
        summary?: string;
        htmlLink?: string;
        start?: { dateTime?: string; date?: string };
        end?: { dateTime?: string; date?: string };
        error?: { message?: string };
      };

      if (!calRes.ok || !created.id) {
        res.status(calRes.status || 500).json({
          error: created.error?.message || 'Could not create Google Calendar event.',
        });
        return;
      }

      res.json({ event: created });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to schedule Calendar event.' });
    }
  });

  app.delete('/api/calendar/events/:eventId', async (req, res) => {
    try {
      const token = extractDriveBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Connect Google Calendar to manage events.' });
        return;
      }

      const { eventId } = req.params;
      if (!isValidCalendarEventId(eventId)) {
        res.status(400).json({ error: 'Invalid Google Calendar event identifier.' });
        return;
      }

      const delRes = await fetch(
        `https://www.googleapis.com/calendar/v3/calendars/primary/events/${eventId}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        }
      );

      if (delRes.status === 401 || delRes.status === 403) {
        res.status(401).json({
          error: 'Google Calendar session expired or missing permissions. Please reconnect Google Calendar.',
        });
        return;
      }

      if (!delRes.ok && delRes.status !== 204) {
        const errPayload = (await delRes.json().catch(() => ({}))) as { error?: { message?: string } };
        res.status(delRes.status).json({
          error: errPayload.error?.message || 'Could not delete Google Calendar event.',
        });
        return;
      }

      res.json({ ok: true, eventId });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete Calendar event.' });
    }
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const devKillSwitchSw = `
self.addEventListener('install', () => {
  self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
      await self.registration.unregister();
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      for (const client of windowClients) {
        if ('navigate' in client) {
          client.navigate(client.url).catch(() => {});
        }
      }
    })()
  );
});
`.trim();

    app.get(['/dev-sw.js', '/sw.js'], (_req, res) => {
      res
        .status(200)
        .set({
          'Content-Type': 'application/javascript; charset=utf-8',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
        })
        .send(devKillSwitchSw);
    });

    app.get('/manifest.webmanifest', (_req, res) => {
      res
        .status(200)
        .set({
          'Content-Type': 'application/manifest+json; charset=utf-8',
          'Cache-Control': 'no-cache',
        })
        .json({
          id: '/',
          name: 'Rubum AI — Commute Audio Briefings',
          short_name: 'Rubum AI',
          description:
            'Turn long-form articles and research notes into natural-sounding narrated audio playlists with playback speed controls for your commute.',
          theme_color: '#1d4ed8',
          background_color: '#f8fafc',
          display: 'standalone',
          orientation: 'portrait-primary',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        });
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
      },
      appType: 'custom',
    });
    app.use(vite.middlewares);

    app.use('*', async (req, res, next) => {
      try {
        const url = req.originalUrl;
        const templatePath = path.resolve(__dirname, 'index.html');
        let template = fs.readFileSync(templatePath, 'utf-8');
        template = await vite.transformIndexHtml(url, template);
        if (!template.includes('rel="manifest"')) {
          template = template.replace(
            '</head>',
            '    <link rel="manifest" href="/manifest.webmanifest" />\n  </head>'
          );
        }
        res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
      } catch (e) {
        vite.ssrFixStacktrace(e as Error);
        next(e);
      }
    });
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Rubum AI server listening on http://localhost:${port}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start Rubum AI server:', err);
  process.exit(1);
});
