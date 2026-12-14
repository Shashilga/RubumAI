import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ExternalLink,
  FileText,
  FolderOpen,
  Loader2,
  MessageSquare,
  Mic,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import { SAMPLE_ARTICLE_TEMPLATES } from '../data/seedBriefings';
import { ConfirmDialog } from './ConfirmDialog';
import { useFirebase } from './FirebaseProvider';
import { GoogleSignInButton } from './GoogleSignInButton';
import {
  VOICE_OPTIONS,
  type BriefingFormat,
  type BriefingTrack,
  type DocumentAnalysisResult,
  type DriveFileItem,
  type VoiceId,
} from '../types';
import {
  calculateAdjustedDuration,
  countWords,
  estimateSpeechSeconds,
  formatDuration,
  validateArticleInput,
} from '../utils/briefingMath';

function formatDriveMimeLabel(mimeType: string, name: string): string {
  if (mimeType === 'application/vnd.google-apps.document') return 'Google Doc';
  if (mimeType === 'application/vnd.google-apps.spreadsheet') return 'Google Sheet';
  if (mimeType === 'application/vnd.google-apps.presentation') return 'Google Slides';
  if (mimeType === 'application/pdf') return 'PDF';
  if (mimeType.includes('wordprocessingml')) return 'Word (.docx)';
  if (mimeType.includes('spreadsheetml')) return 'Excel (.xlsx)';
  if (mimeType.includes('presentationml')) return 'PowerPoint (.pptx)';
  if (mimeType.startsWith('text/')) return 'Text';
  const ext = name.split('.').pop();
  return ext ? ext.toUpperCase() : 'File';
}

interface BriefingComposerProps {
  defaultVoice: VoiceId;
  defaultFormat: BriefingFormat;
  playbackRate: number;
  onBriefingCreated: (track: BriefingTrack, autoPlay: boolean) => void;
  onCancel: () => void;
}

const FORMAT_OPTIONS: Array<{
  id: BriefingFormat;
  label: string;
  subtitle: string;
}> = [
  {
    id: 'digest',
    label: 'Briefing Digest',
    subtitle: 'Distills articles or raw notes into crisp spoken chapters.',
  },
  {
    id: 'verbatim',
    label: 'Verbatim Read',
    subtitle: 'Reads your exact words cleanly, stripping URLs and symbols.',
  },
  {
    id: 'podcast',
    label: 'Two-Host Dialogue',
    subtitle: 'Adapts material into an Alex & Sam commute conversation.',
  },
];

export function BriefingComposer({
  defaultVoice,
  defaultFormat,
  playbackRate,
  onBriefingCreated,
  onCancel,
}: BriefingComposerProps) {
  const { user, driveAccessToken, connectGoogleDrive } = useFirebase();

  const [sourceMode, setSourceMode] = useState<'paste' | 'document' | 'drive'>('paste');
  const [title, setTitle] = useState('');
  const [rawText, setRawText] = useState('');
  const [format, setFormat] = useState<BriefingFormat>(defaultFormat);
  const [voice, setVoice] = useState<VoiceId>(defaultVoice);
  const [autoPlay, setAutoPlay] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Document upload + grounded Q&A state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [docAnalysis, setDocAnalysis] = useState<DocumentAnalysisResult | null>(null);
  const [isAnalyzingDoc, setIsAnalyzingDoc] = useState(false);
  const [docQuestion, setDocQuestion] = useState('');
  const [docAnswer, setDocAnswer] = useState<string | null>(null);
  const [isAskingDoc, setIsAskingDoc] = useState(false);

  // Google Drive browser state
  const [driveFiles, setDriveFiles] = useState<DriveFileItem[]>([]);
  const [driveSearch, setDriveSearch] = useState('');
  const [isLoadingDrive, setIsLoadingDrive] = useState(false);
  const [importingDriveId, setImportingDriveId] = useState<string | null>(null);
  const [driveNeedsReconnect, setDriveNeedsReconnect] = useState(false);
  const [pendingDeleteDriveFile, setPendingDeleteDriveFile] = useState<DriveFileItem | null>(null);
  const [isDeletingDriveFile, setIsDeletingDriveFile] = useState(false);

  const loadDriveFiles = useCallback(
    async (queryText = driveSearch) => {
      if (!driveAccessToken) return;
      setIsLoadingDrive(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (queryText.trim()) params.set('q', queryText.trim());
        const res = await fetch(`/api/drive/files?${params.toString()}`, {
          headers: { Authorization: `Bearer ${driveAccessToken}` },
        });
        const data = (await res.json().catch(() => ({}))) as {
          files?: DriveFileItem[];
          error?: string;
        };
        if (res.status === 401) {
          setDriveNeedsReconnect(true);
          throw new Error(data.error || 'Reconnect Google Drive to browse files.');
        }
        if (!res.ok) {
          throw new Error(data.error || 'Could not load Google Drive files.');
        }
        setDriveNeedsReconnect(false);
        setDriveFiles(data.files ?? []);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to list Google Drive files.');
      } finally {
        setIsLoadingDrive(false);
      }
    },
    [driveAccessToken, driveSearch]
  );

  useEffect(() => {
    if (sourceMode === 'drive' && driveAccessToken) {
      void loadDriveFiles('');
    }
  }, [sourceMode, driveAccessToken]); // eslint-disable-line react-hooks/exhaustive-deps

  const words = countWords(rawText);
  const rawSeconds = estimateSpeechSeconds(rawText);
  const digestEstimateSeconds = format === 'verbatim' ? rawSeconds : Math.round(rawSeconds * 0.55);
  const adjustedSeconds = calculateAdjustedDuration(digestEstimateSeconds, playbackRate);

  const handleApplyTemplate = (sampleTitle: string, sampleText: string) => {
    setSourceMode('paste');
    setTitle(sampleTitle);
    setRawText(sampleText);
    setError(null);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setSelectedFile(file);
    setDocAnalysis(null);
    setDocAnswer(null);
    setError(null);
  };

  const handleAnalyzeDocument = async () => {
    if (!selectedFile) {
      setError('Choose a .pdf, .docx, .xlsx, .pptx, or .txt document first.');
      return;
    }

    setError(null);
    setIsAnalyzingDoc(true);
    setDocAnswer(null);

    try {
      const formData = new FormData();
      formData.append('file', selectedFile);
      if (title.trim()) {
        formData.append('title', title.trim());
      }

      const response = await fetch('/api/analyze-doc', {
        method: 'POST',
        body: formData,
      });

      const data = (await response.json().catch(() => ({}))) as DocumentAnalysisResult & {
        error?: string;
      };

      if (!response.ok || !Array.isArray(data.chapters)) {
        throw new Error(data.error || 'Could not analyze the uploaded document.');
      }

      setDocAnalysis(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to analyze document.');
    } finally {
      setIsAnalyzingDoc(false);
    }
  };

  const handleAskDocument = async (e: FormEvent) => {
    e.preventDefault();
    if (!docAnalysis || !docQuestion.trim()) return;

    setIsAskingDoc(true);
    setError(null);

    try {
      const response = await fetch('/api/ask-doc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: docQuestion.trim(),
          contextText: docAnalysis.extractedContext,
          title: docAnalysis.title,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { answer?: string; error?: string };
      if (!response.ok || !data.answer) {
        throw new Error(data.error || 'Could not answer question from document.');
      }
      setDocAnswer(data.answer);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to query document.');
    } finally {
      setIsAskingDoc(false);
    }
  };

  const handleImportDriveFile = async (file: DriveFileItem) => {
    if (!driveAccessToken) {
      setDriveNeedsReconnect(true);
      return;
    }
    setError(null);
    setDocAnswer(null);
    setDocAnalysis(null);
    setImportingDriveId(file.id);

    try {
      const res = await fetch('/api/drive/import', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${driveAccessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fileId: file.id,
          title: title.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as DocumentAnalysisResult & {
        error?: string;
      };
      if (res.status === 401) {
        setDriveNeedsReconnect(true);
        throw new Error(data.error || 'Reconnect Google Drive to import files.');
      }
      if (!res.ok || !Array.isArray(data.chapters)) {
        throw new Error(data.error || 'Could not import Google Drive file.');
      }
      setDocAnalysis(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import Google Drive file.');
    } finally {
      setImportingDriveId(null);
    }
  };

  const handleConfirmDeleteDriveFile = async () => {
    if (!pendingDeleteDriveFile || !driveAccessToken) return;
    setIsDeletingDriveFile(true);
    setError(null);

    try {
      const res = await fetch(`/api/drive/files/${encodeURIComponent(pendingDeleteDriveFile.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${driveAccessToken}` },
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.status === 401) {
        setDriveNeedsReconnect(true);
        throw new Error(data.error || 'Reconnect Google Drive to manage files.');
      }
      if (!res.ok) {
        throw new Error(data.error || 'Could not delete Google Drive file.');
      }
      setDriveFiles((prev) => prev.filter((f) => f.id !== pendingDeleteDriveFile.id));
      setPendingDeleteDriveFile(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete Drive file.');
      setPendingDeleteDriveFile(null);
    } finally {
      setIsDeletingDriveFile(false);
    }
  };

  const handleAddAnalyzedDocToQueue = () => {
    if (!docAnalysis) return;
    const newTrack: BriefingTrack = {
      id: `${sourceMode === 'drive' ? 'drive' : 'doc'}-${Date.now()}`,
      title: title.trim() || docAnalysis.title,
      summary: docAnalysis.summary,
      sourceCategory: docAnalysis.sourceCategory || (sourceMode === 'drive' ? 'Google Drive' : 'Document'),
      sourceWordCount: docAnalysis.sourceWordCount,
      format: 'digest',
      voice,
      createdAt: new Date().toISOString(),
      chapters: docAnalysis.chapters,
      played: false,
    };
    onBriefingCreated(newTrack, autoPlay);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (sourceMode === 'document') {
      if (docAnalysis) {
        handleAddAnalyzedDocToQueue();
      } else {
        await handleAnalyzeDocument();
      }
      return;
    }

    if (sourceMode === 'drive') {
      if (docAnalysis) {
        handleAddAnalyzedDocToQueue();
      } else {
        setError('Import a file from Google Drive above before adding it to your commute queue.');
      }
      return;
    }

    const validation = validateArticleInput(rawText);
    if (!validation.valid) {
      setError(validation.error ?? 'Please enter valid article text.');
      return;
    }

    setError(null);
    setIsSubmitting(true);

    try {
      const response = await fetch('/api/briefing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawText,
          title: title.trim() || undefined,
          format,
        }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        title?: string;
        summary?: string;
        sourceCategory?: string;
        sourceWordCount?: number;
        chapters?: BriefingTrack['chapters'];
        error?: string;
      };

      if (!response.ok || !Array.isArray(data.chapters) || data.chapters.length === 0) {
        throw new Error(data.error || 'Could not build briefing from the submitted text.');
      }

      const newTrack: BriefingTrack = {
        id: `briefing-${Date.now()}`,
        title: data.title || title.trim() || 'Commute Briefing',
        summary: data.summary || 'Narrated audio briefing prepared for your commute.',
        sourceCategory: data.sourceCategory || 'Article',
        sourceWordCount: data.sourceWordCount ?? words,
        format,
        voice,
        createdAt: new Date().toISOString(),
        chapters: data.chapters,
        played: false,
      };

      onBriefingCreated(newTrack, autoPlay);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create audio briefing.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <section
      aria-labelledby="composer-heading"
      className="bg-white border border-slate-200 rounded-xl p-5 md:p-7 space-y-6"
    >
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 id="composer-heading" className="font-display text-2xl font-bold text-slate-900">
            Turn reading into a commute briefing
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 max-w-2xl">
            Paste long-form articles or import PDF, Word, Excel, and PowerPoint files to extract spoken chapters and ask grounded questions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0" role="tablist" aria-label="Input source mode">
          <button
            type="button"
            role="tab"
            aria-selected={sourceMode === 'paste'}
            onClick={() => { setSourceMode('paste'); setError(null); }}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              sourceMode === 'paste'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Paste Text
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sourceMode === 'document'}
            onClick={() => { setSourceMode('document'); setError(null); }}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              sourceMode === 'document'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Import Document
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sourceMode === 'drive'}
            onClick={() => { setSourceMode('drive'); setError(null); }}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              sourceMode === 'drive'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Google Drive
          </button>
        </div>
      </div>

      <form onSubmit={handleSubmit} noValidate className="space-y-6">
        <div className="space-y-4">
          <div>
            <label htmlFor="briefing-title" className="block text-sm font-medium text-slate-800 mb-1.5">
              Briefing Title <span className="text-slate-400 font-normal">(optional — auto-detected if blank)</span>
            </label>
            <input
              id="briefing-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Q4 Grid Storage Report or Board Memo"
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          {sourceMode === 'paste' ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="briefing-source-text" className="block text-sm font-medium text-slate-800">
                  Article or Research Notes
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  {SAMPLE_ARTICLE_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.label}
                      type="button"
                      onClick={() => handleApplyTemplate(tpl.title, tpl.text)}
                      className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
                    >
                      Load: {tpl.label}
                    </button>
                  ))}
                  <span className="font-mono text-xs text-slate-500 tabular-nums" data-testid="composer-word-estimate">
                    {words.toLocaleString()} words
                    {words > 0 ? ` · ~${formatDuration(adjustedSeconds)} listen at ${playbackRate}×` : ''}
                  </span>
                </div>
              </div>
              <textarea
                id="briefing-source-text"
                rows={7}
                value={rawText}
                onChange={(e) => {
                  setRawText(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Paste your long-form article, newsletter, meeting memo, or research notes here…"
                className="w-full px-3.5 py-3 text-sm leading-relaxed bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          ) : (
            <div className="space-y-4">
              {sourceMode === 'document' ? (
                <div className="border-2 border-dashed border-slate-300 rounded-xl p-5 bg-slate-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                      <FileText className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {selectedFile ? selectedFile.name : 'Upload PDF, DOCX, XLSX, PPTX, or TXT'}
                      </p>
                      <p className="text-xs text-slate-600 mt-0.5">
                        {selectedFile
                          ? `${(selectedFile.size / 1024).toFixed(1)} KB ready for structural extraction and audio chapters.`
                          : 'Up to 20 MB. Extracts structured takeaways, spoken chapters, and grounded Q&A context.'}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer transition-colors whitespace-nowrap">
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{selectedFile ? 'Replace File' : 'Choose File'}</span>
                      <input
                        type="file"
                        accept=".pdf,.docx,.xlsx,.pptx,.txt,.md"
                        onChange={handleFileChange}
                        className="sr-only"
                        data-testid="doc-file-input"
                      />
                    </label>

                    <button
                      type="button"
                      disabled={!selectedFile || isAnalyzingDoc}
                      onClick={() => void handleAnalyzeDocument()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                    >
                      {isAnalyzingDoc ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                          <span>Analyzing…</span>
                        </>
                      ) : (
                        <span>Analyze File</span>
                      )}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {!driveAccessToken || driveNeedsReconnect ? (
                    <div className="border border-slate-200 rounded-xl p-5 bg-slate-50/70 space-y-3">
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                          <FolderOpen className="w-5 h-5" aria-hidden="true" />
                        </div>
                        <div className="space-y-1">
                          <p className="text-sm font-semibold text-slate-900">
                            {user ? 'Connect Google Drive access' : 'Sign in to import from Google Drive'}
                          </p>
                          <p className="text-xs text-slate-600 max-w-xl">
                            {user
                              ? 'Your account session is active, and Google Drive needs a fresh in-memory authorization for this browser session.'
                              : 'Browse Google Docs, Sheets, Slides, PDFs, and Office files in your Google Drive and convert them directly into spoken commute briefings.'}
                          </p>
                        </div>
                      </div>
                      <GoogleSignInButton
                        onClick={() => {
                          setDriveNeedsReconnect(false);
                          void connectGoogleDrive();
                        }}
                        label={user ? 'Connect Google Drive' : 'Sign in with Google'}
                      />
                    </div>
                  ) : (
                    <div className="border border-slate-200 rounded-xl overflow-hidden">
                      <div className="p-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-2">
                        <div className="relative flex-1 min-w-[180px]">
                          <Search
                            className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                            aria-hidden="true"
                          />
                          <input
                            type="search"
                            value={driveSearch}
                            onChange={(e) => setDriveSearch(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void loadDriveFiles(driveSearch);
                              }
                            }}
                            placeholder="Search Google Drive files…"
                            aria-label="Search Google Drive files"
                            className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={isLoadingDrive}
                          onClick={() => void loadDriveFiles(driveSearch)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 rounded-lg whitespace-nowrap"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${isLoadingDrive ? 'animate-spin' : ''}`} aria-hidden="true" />
                          <span>Refresh</span>
                        </button>
                      </div>

                      {isLoadingDrive && driveFiles.length === 0 ? (
                        <div className="p-6 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                          <Loader2 className="w-4 h-4 animate-spin text-blue-700" aria-hidden="true" />
                          <span>Loading files from Google Drive…</span>
                        </div>
                      ) : driveFiles.length === 0 ? (
                        <div className="p-6 text-center text-xs text-slate-600">
                          No matching files found in your Google Drive.
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-200 max-h-64 overflow-y-auto" data-testid="drive-files-list">
                          {driveFiles.map((file) => {
                            const isImporting = importingDriveId === file.id;
                            return (
                              <div
                                key={file.id}
                                className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-white hover:bg-slate-50/70"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <p className="text-sm font-medium text-slate-900 truncate">{file.name}</p>
                                    {file.webViewLink && (
                                      <a
                                        href={file.webViewLink}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        aria-label={`Open "${file.name}" in Google Drive`}
                                        className="text-slate-400 hover:text-blue-700 shrink-0"
                                      >
                                        <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                                      </a>
                                    )}
                                  </div>
                                  <p className="text-xs text-slate-500 font-mono">
                                    {formatDriveMimeLabel(file.mimeType, file.name)}
                                    {file.modifiedTime
                                      ? ` · Updated ${new Date(file.modifiedTime).toLocaleDateString()}`
                                      : ''}
                                  </p>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    disabled={importingDriveId !== null}
                                    onClick={() => void handleImportDriveFile(file)}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
                                  >
                                    {isImporting ? (
                                      <>
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                        <span>Importing…</span>
                                      </>
                                    ) : (
                                      <span>Import</span>
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setPendingDeleteDriveFile(file)}
                                    aria-label={`Delete "${file.name}" from Google Drive`}
                                    className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {docAnalysis && (
                <div className="border border-slate-200 rounded-xl p-4 bg-slate-50 space-y-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200 pb-3">
                    <div>
                      <h2 className="font-display text-base font-bold text-slate-900">
                        {docAnalysis.title}
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {docAnalysis.sourceCategory} · {docAnalysis.chapters.length} spoken chapters ·{' '}
                        {docAnalysis.sourceWordCount.toLocaleString()} words
                      </p>
                    </div>
                  </div>

                  <p className="text-sm text-slate-700 leading-relaxed">{docAnalysis.summary}</p>

                  {docAnalysis.keyFacts.length > 0 && (
                    <div>
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                        Key Extracted Facts
                      </h3>
                      <ul className="space-y-1.5 text-sm text-slate-700 list-disc pl-5">
                        {docAnalysis.keyFacts.map((fact, idx) => (
                          <li key={idx}>{fact}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Grounded Document Q&A */}
                  <div className="pt-3 border-t border-slate-200 space-y-2.5">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                      <MessageSquare className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
                      <span>Ask a grounded question about this document</span>
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={docQuestion}
                        onChange={(e) => setDocQuestion(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleAskDocument(e);
                          }
                        }}
                        placeholder="e.g., What are the main cost assumptions or deadlines?"
                        className="flex-1 px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                      <button
                        type="button"
                        disabled={isAskingDoc || docQuestion.trim().length < 3}
                        onClick={(e) => void handleAskDocument(e)}
                        className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 rounded-lg whitespace-nowrap"
                      >
                        {isAskingDoc ? 'Checking…' : 'Ask Doc'}
                      </button>
                    </div>
                    {docAnswer && (
                      <div className="p-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-800 leading-relaxed">
                        {docAnswer}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Format & Voice Configuration */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-2">
          {sourceMode === 'paste' && (
            <div>
              <span className="block text-sm font-medium text-slate-800 mb-2">Narration Format</span>
              <div className="space-y-2" role="radiogroup" aria-label="Narration format">
                {FORMAT_OPTIONS.map((opt) => {
                  const selected = format === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => setFormat(opt.id)}
                      className={`w-full text-left p-3 rounded-lg border transition-colors ${
                        selected
                          ? 'border-blue-700 bg-blue-50/70 text-slate-900'
                          : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-semibold">{opt.label}</span>
                        {selected && <span className="text-xs font-medium text-blue-700">Selected</span>}
                      </div>
                      <p className="mt-0.5 text-xs text-slate-600">{opt.subtitle}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className={sourceMode !== 'paste' ? 'lg:col-span-2' : ''}>
            <span className="block text-sm font-medium text-slate-800 mb-2">
              {format === 'podcast' && sourceMode === 'paste'
                ? 'Primary Host Voice (paired with Sam)'
                : 'Narrator Voice'}
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2" role="radiogroup" aria-label="Narrator voice">
              {VOICE_OPTIONS.map((v) => {
                const selected = voice === v.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setVoice(v.id)}
                    className={`text-left p-3 rounded-lg border transition-colors ${
                      selected
                        ? 'border-blue-700 bg-blue-50/70'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                        <Mic className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                        {v.name}
                      </span>
                      {selected && <Volume2 className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />}
                    </div>
                    <p className="mt-0.5 text-xs font-medium text-slate-700">{v.tone}</p>
                    <p className="mt-0.5 text-xs text-slate-500 line-clamp-2">{v.description}</p>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="p-3.5 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg"
          >
            {error}
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pt-3 border-t border-slate-200">
          <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoPlay}
              onChange={(e) => setAutoPlay(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
            />
            <span>Start narrating audio immediately after adding</span>
          </label>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || isAnalyzingDoc || importingDriveId !== null}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
            >
              {isSubmitting || isAnalyzingDoc || importingDriveId !== null ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>
                    {sourceMode === 'paste' ? 'Structuring Briefing…' : 'Processing Document…'}
                  </span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {sourceMode === 'drive'
                      ? docAnalysis
                        ? 'Add Drive Briefing to Queue'
                        : 'Select & Import Drive File'
                      : sourceMode === 'document'
                        ? docAnalysis
                          ? 'Add Document Briefing to Queue'
                          : 'Analyze & Prepare Briefing'
                        : 'Create Audio Briefing'}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </form>

      <ConfirmDialog
        open={Boolean(pendingDeleteDriveFile)}
        title="Delete File from Google Drive?"
        description={
          pendingDeleteDriveFile
            ? `Are you sure you want to permanently delete "${pendingDeleteDriveFile.name}" from your Google Drive? This action cannot be undone.`
            : ''
        }
        confirmLabel="Delete File"
        destructive
        isBusy={isDeletingDriveFile}
        onConfirm={() => void handleConfirmDeleteDriveFile()}
        onCancel={() => setPendingDeleteDriveFile(null)}
      />
    </section>
  );
}
