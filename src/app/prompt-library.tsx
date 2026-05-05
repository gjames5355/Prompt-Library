'use client';

import * as React from 'react';
import { Download, Heart, Upload } from 'lucide-react';
import { toast } from 'sonner';

import { PromptEffectivenessRating } from '@/components/prompt-effectiveness-rating';
import { PromptMetadataPanel } from '@/components/prompt-metadata-panel';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { Textarea } from '@/components/ui/textarea';
import {
  applyImportToPrompts,
  buildExportDocument,
  commitImportedPromptsWithBackup,
  downloadPromptLibraryExport,
  exportSinglePromptDownload,
  getDuplicateIdsBetween,
  parsePromptLibraryImportJson,
  type PromptLibraryExportDocument,
  validateImportExportDocument,
} from '@/lib/prompt-library-export-import';
import {
  estimateTokens,
  trackModel,
  updateTimestamps,
  type MetadataObject,
} from '@/lib/prompt-metadata';
import {
  PROMPT_LIBRARY_LEGACY_STORAGE_KEY,
  PROMPT_LIBRARY_STORAGE_KEY,
  safeParseStoredPrompts,
  serializeStoredPrompts,
  type StoredPrompt,
} from '@/lib/stored-prompts';
import { cn } from '@/lib/utils';

const createId = (): string => {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
};

const readFileAsUtf8Text = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (): void => {
      resolve(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = (): void => {
      reject(new Error(reader.error?.message ?? 'Could not read file'));
    };
    reader.readAsText(file, 'utf-8');
  });

export const PromptLibrary: React.FC = () => {
  const [title, setTitle] = React.useState('');
  const [content, setContent] = React.useState('');
  const [modelName, setModelName] = React.useState('');
  const [promptIsCode, setPromptIsCode] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [libraryFilter, setLibraryFilter] = React.useState<'all' | 'favorites'>('all');
  const [prompts, setPrompts] = React.useState<StoredPrompt[]>([]);
  const [hydrated, setHydrated] = React.useState(false);
  const [expandedPromptIds, setExpandedPromptIds] = React.useState<Set<string>>(() => new Set());

  const importFileInputRef = React.useRef<HTMLInputElement>(null);
  const importDialogRef = React.useRef<HTMLDialogElement>(null);
  const [importDialog, setImportDialog] = React.useState<
    | { open: false }
    | { open: true; fileName: string; document: PromptLibraryExportDocument }
  >({ open: false });
  const [importMode, setImportMode] = React.useState<'replace-all' | 'merge'>('merge');
  const [importConflict, setImportConflict] = React.useState<'keep-local' | 'use-imported'>(
    'keep-local',
  );

  React.useEffect(() => {
    let raw: string | null = localStorage.getItem(PROMPT_LIBRARY_STORAGE_KEY);
    if (raw === null) raw = localStorage.getItem(PROMPT_LIBRARY_LEGACY_STORAGE_KEY);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional hydration from localStorage
    setPrompts(safeParseStoredPrompts(raw));
    setHydrated(true);
  }, []);

  React.useEffect(() => {
    if (!hydrated) return;
    localStorage.setItem(PROMPT_LIBRARY_STORAGE_KEY, JSON.stringify(prompts));
  }, [prompts, hydrated]);

  React.useEffect(() => {
    const el = importDialogRef.current;
    if (!el) return;
    if (importDialog.open) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [importDialog]);

  const closeImportDialog = (): void => {
    importDialogRef.current?.close();
  };

  const handleImportDialogClosed = (): void => {
    setImportDialog({ open: false });
    setImportMode('merge');
    setImportConflict('keep-local');
  };

  const canSave = content.trim().length > 0 && modelName.trim().length > 0;

  const filteredPrompts = React.useMemo(() => {
    const byScope = libraryFilter === 'favorites' ? prompts.filter((p) => p.isFavorite) : prompts;
    const q = query.trim().toLowerCase();
    const scoped = !q
      ? byScope
      : byScope.filter((p) => {
          return p.title.toLowerCase().includes(q) || p.content.toLowerCase().includes(q);
        });
    return [...scoped].sort(
      (a, b) =>
        new Date(b.metadata.createdAt).getTime() - new Date(a.metadata.createdAt).getTime(),
    );
  }, [prompts, query, libraryFilter]);

  const handleExportAll = (): void => {
    try {
      const doc = buildExportDocument(prompts);
      downloadPromptLibraryExport(doc);
      toast.success(`Exported ${doc.prompts.length} prompt(s)`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Export failed');
    }
  };

  const handleExportOne = (p: StoredPrompt): void => {
    try {
      exportSinglePromptDownload(p);
      toast.success('Exported prompt');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Export failed');
    }
  };

  const handleImportPickClick = (): void => {
    importFileInputRef.current?.click();
  };

  const handleImportFileChange = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await readFileAsUtf8Text(file);
      const parsed = parsePromptLibraryImportJson(text);
      const validated = validateImportExportDocument(parsed);
      if (!validated.ok) {
        toast.error('Import validation failed', {
          description: validated.errors.slice(0, 8).join('\n'),
          duration: 12_000,
        });
        return;
      }
      setImportMode('merge');
      setImportConflict('keep-local');
      setImportDialog({ open: true, fileName: file.name, document: validated.document });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not import file');
    }
  };

  const handleConfirmImport = (): void => {
    if (!importDialog.open) return;
    const { document } = importDialog;
    const duplicateIds = getDuplicateIdsBetween(prompts, document.prompts);
    const onConflict =
      importMode === 'merge' && duplicateIds.length > 0 ? importConflict : undefined;
    const applied = applyImportToPrompts(prompts, document.prompts, {
      mode: importMode,
      onConflict,
    });
    if (!applied.ok) {
      toast.error('Import failed', {
        description: applied.errors.join('\n'),
        duration: 12_000,
      });
      return;
    }
    const currentSerialized = serializeStoredPrompts(prompts);
    const commit = commitImportedPromptsWithBackup(currentSerialized, applied.prompts);
    if (!commit.ok) {
      toast.error('Import could not be saved', {
        description: commit.errors.join('\n'),
        duration: 14_000,
      });
      return;
    }
    setPrompts(applied.prompts);
    importDialogRef.current?.close();
    toast.success('Import completed', {
      description: `Saved ${applied.prompts.length} prompt(s). A backup of your previous library was stored locally before import.`,
    });
  };

  const handleSave = (): void => {
    if (!canSave) return;
    const trimmedContent = content.trim();
    const trimmedModel = modelName.trim();
    try {
      const base = trackModel(trimmedModel, trimmedContent);
      const metadata: MetadataObject = {
        ...base,
        tokenEstimate: estimateTokens(trimmedContent, promptIsCode),
      };
      const newPrompt: StoredPrompt = {
        id: createId(),
        title: title.trim().length > 0 ? title.trim() : 'Untitled prompt',
        content: trimmedContent,
        createdAt: Date.parse(metadata.createdAt),
        metadata,
        promptIsCode,
        isFavorite: false,
        effectivenessRating: 0,
      };
      setPrompts((prev) =>
        [newPrompt, ...prev].sort(
          (a, b) =>
            new Date(b.metadata.createdAt).getTime() - new Date(a.metadata.createdAt).getTime(),
        ),
      );
      setTitle('');
      setContent('');
      setModelName('');
      setPromptIsCode(false);
      toast.success('Prompt saved');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save prompt metadata');
    }
  };

  const handleBumpUpdatedAt = (id: string): void => {
    setPrompts((prev) =>
      prev.map((p) => {
        if (p.id !== id) return p;
        try {
          return { ...p, metadata: updateTimestamps(p.metadata) };
        } catch (e) {
          toast.error(e instanceof Error ? e.message : 'Could not update timestamps');
          return p;
        }
      }),
    );
  };

  const handleDelete = (id: string): void => {
    setPrompts((prev) => prev.filter((p) => p.id !== id));
    setExpandedPromptIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  const handleDeleteAll = (): void => {
    setPrompts([]);
    setExpandedPromptIds(new Set());
  };

  const handleToggleExpanded = (id: string): void => {
    setExpandedPromptIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCopy = async (prompt: StoredPrompt): Promise<void> => {
    try {
      await navigator.clipboard.writeText(prompt.content);
      toast.success('Copied to clipboard');
    } catch {
      toast.error('Could not copy to clipboard');
    }
  };

  const handleToggleFavorite = (id: string): void => {
    setPrompts((prev) =>
      prev.map((p) => (p.id === id ? { ...p, isFavorite: !p.isFavorite } : p)),
    );
  };

  const handleEffectivenessRatingChange = (id: string, rating: number): void => {
    setPrompts((prev) => prev.map((p) => (p.id === id ? { ...p, effectivenessRating: rating } : p)));
  };

  const duplicateCountForDialog = importDialog.open
    ? getDuplicateIdsBetween(prompts, importDialog.document.prompts).length
    : 0;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card className="h-fit">
        <CardHeader>
          <CardTitle>New prompt</CardTitle>
          <CardDescription>Give it a clear title and the full prompt text.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="title">
              Title
            </label>
            <Input
              id="title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Concise bug report prompt"
              autoComplete="off"
            />
            <p className="text-xs text-muted-foreground">Optional. If left blank, we’ll save it as “Untitled prompt”.</p>
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="content">
              Prompt
            </label>
            <Textarea
              id="content"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Write your prompt here…"
              className="min-h-40"
            />
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="model">
              Model
            </label>
            <Input
              id="model"
              value={modelName}
              onChange={(e) => setModelName(e.target.value)}
              placeholder="e.g. gpt-4.1 or claude-3-5-sonnet"
              maxLength={100}
              autoComplete="off"
            />
            <p className="text-xs text-muted-foreground">Required. Stored with prompt metadata (max 100 characters).</p>
          </div>

          <div className="flex items-start gap-2 rounded-md border border-border/80 bg-muted/30 px-3 py-2">
            <input
              id="prompt-is-code"
              type="checkbox"
              className="mt-1 size-4 shrink-0 accent-primary"
              checked={promptIsCode}
              onChange={(e) => setPromptIsCode(e.target.checked)}
            />
            <label htmlFor="prompt-is-code" className="text-sm leading-snug">
              <span className="font-medium">Code-heavy prompt</span>
              <span className="block text-muted-foreground">
                Applies a 1.3× factor to the token estimate (same rule as <code className="text-xs">estimateTokens</code>).
              </span>
            </label>
          </div>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted-foreground">
              Saved to this browser only (via <span className="font-medium">localStorage</span>).
            </p>
            <Button onClick={handleSave} disabled={!canSave}>
              Save prompt
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div className="space-y-1">
              <CardTitle>Saved prompts</CardTitle>
              <CardDescription>
                {prompts.length === 0 ? 'No prompts yet.' : `${prompts.length} total`}
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={importFileInputRef}
                type="file"
                accept="application/json,.json"
                className="sr-only"
                aria-hidden
                tabIndex={-1}
                onChange={(e) => void handleImportFileChange(e)}
              />
              <Button type="button" variant="outline" size="sm" onClick={handleExportAll}>
                <Download className="size-4" aria-hidden />
                Export all
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={handleImportPickClick}>
                <Upload className="size-4" aria-hidden />
                Import
              </Button>
              <Button variant="outline" onClick={handleDeleteAll} disabled={prompts.length === 0}>
                Delete all
              </Button>
            </div>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="space-y-2" role="group" aria-label="Show prompts">
              <p className="text-sm font-medium">View</p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant={libraryFilter === 'all' ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => setLibraryFilter('all')}
                  aria-pressed={libraryFilter === 'all'}
                >
                  All
                </Button>
                <Button
                  type="button"
                  variant={libraryFilter === 'favorites' ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => setLibraryFilter('favorites')}
                  aria-pressed={libraryFilter === 'favorites'}
                >
                  Favorites
                </Button>
              </div>
            </div>
            <div className="min-w-0 flex-1 space-y-2 sm:max-w-xs">
              <label className="text-sm font-medium" htmlFor="search">
                Search
              </label>
              <Input
                id="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter by title or content…"
                autoComplete="off"
              />
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <Separator />

          {filteredPrompts.length === 0 ? (
            <div className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
              {prompts.length === 0 ? (
                <p>Create your first prompt on the left.</p>
              ) : libraryFilter === 'favorites' && !prompts.some((p) => p.isFavorite) ? (
                <p>No favorites yet. Use the heart on a prompt card to save it here.</p>
              ) : query.trim().length > 0 ? (
                <p>No prompts match your search.</p>
              ) : (
                <p>No prompts match the current filters.</p>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {filteredPrompts.map((p) => {
                const isExpanded = expandedPromptIds.has(p.id);
                return (
                  <Card key={p.id}>
                    <CardHeader className="space-y-3">
                      <div className="flex items-start gap-3">
                        <div className="min-w-0 flex-1 space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <CardTitle className="text-base leading-snug">{p.title}</CardTitle>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              className={cn(
                                'shrink-0 transition-colors duration-150 active:scale-95',
                                p.isFavorite
                                  ? 'text-red-500 hover:text-red-600'
                                  : 'text-muted-foreground hover:text-red-500/90',
                              )}
                              aria-pressed={p.isFavorite}
                              aria-label={p.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                              onClick={() => handleToggleFavorite(p.id)}
                            >
                              <Heart
                                className={cn('size-4', p.isFavorite ? 'fill-current' : 'fill-transparent')}
                                strokeWidth={1.75}
                              />
                            </Button>
                          </div>
                          <PromptMetadataPanel metadata={p.metadata} className="mt-1" />
                          <div className="space-y-1">
                            <p className="text-xs font-medium text-muted-foreground">Effectiveness</p>
                            <PromptEffectivenessRating
                              value={p.effectivenessRating}
                              onChange={(n) => handleEffectivenessRatingChange(p.id, n)}
                            />
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button variant="outline" size="sm" onClick={() => handleToggleExpanded(p.id)}>
                          {isExpanded ? 'Hide' : 'Show'}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-label={`Export “${p.title}” as JSON`}
                          onClick={() => handleExportOne(p)}
                        >
                          <Download className="size-4" aria-hidden />
                          Export
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => void handleCopy(p)}>
                          Copy
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => handleBumpUpdatedAt(p.id)}>
                          Bump updated
                        </Button>
                        <Button variant="destructive" size="sm" onClick={() => handleDelete(p.id)}>
                          Delete
                        </Button>
                      </div>
                    </CardHeader>
                    <CardContent>
                      <div className="relative">
                        <pre
                          className={[
                            'whitespace-pre-wrap rounded-md bg-muted p-3 text-sm leading-6 text-foreground/90',
                            isExpanded ? 'max-h-none' : 'max-h-28 overflow-hidden',
                          ].join(' ')}
                        >
                          {p.content}
                        </pre>
                        {!isExpanded ? (
                          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 rounded-b-md bg-linear-to-t from-muted to-muted/0" />
                        ) : null}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <dialog
        ref={importDialogRef}
        className="fixed left-1/2 top-1/2 z-50 w-[min(100%-2rem,28rem)] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-background p-0 text-foreground shadow-xl backdrop:bg-black/50"
        onClose={handleImportDialogClosed}
      >
        {importDialog.open ? (
          <div className="flex max-h-[min(85dvh,32rem)] flex-col gap-4 p-5">
            <div className="space-y-1">
              <h2 className="text-lg font-semibold leading-tight">Import prompts</h2>
              <p className="text-sm text-muted-foreground">
                File: <span className="font-medium text-foreground">{importDialog.fileName}</span>
              </p>
              <p className="text-xs text-muted-foreground">
                Format v{importDialog.document.formatVersion} · Exported{' '}
                {importDialog.document.exportedAt} · {importDialog.document.prompts.length} prompt(s) in file
              </p>
            </div>

            <div className="space-y-3 overflow-y-auto pr-1 text-sm">
              <fieldset className="space-y-2">
                <legend className="font-medium">How should this import be applied?</legend>
                <label className="flex cursor-pointer items-start gap-2 rounded-md border border-border/80 p-3 has-[:checked]:border-primary/60 has-[:checked]:bg-muted/40">
                  <input
                    type="radio"
                    name="import-mode"
                    className="mt-0.5 accent-primary"
                    checked={importMode === 'merge'}
                    onChange={() => setImportMode('merge')}
                  />
                  <span>
                    <span className="font-medium">Merge into current library</span>
                    <span className="mt-0.5 block text-muted-foreground">
                      Add new prompts and optionally resolve ID overlaps with prompts already in this browser.
                    </span>
                  </span>
                </label>
                <label className="flex cursor-pointer items-start gap-2 rounded-md border border-border/80 p-3 has-[:checked]:border-primary/60 has-[:checked]:bg-muted/40">
                  <input
                    type="radio"
                    name="import-mode"
                    className="mt-0.5 accent-primary"
                    checked={importMode === 'replace-all'}
                    onChange={() => setImportMode('replace-all')}
                  />
                  <span>
                    <span className="font-medium">Replace entire library</span>
                    <span className="mt-0.5 block text-muted-foreground">
                      Delete all locally saved prompts and use only the prompts from this file.
                    </span>
                  </span>
                </label>
              </fieldset>

              {importMode === 'merge' && duplicateCountForDialog > 0 ? (
                <fieldset className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3">
                  <legend className="px-1 text-sm font-medium text-amber-900 dark:text-amber-100">
                    ID conflicts ({duplicateCountForDialog})
                  </legend>
                  <p className="text-xs text-muted-foreground">
                    Some imported prompts use the same IDs as prompts already saved here. Choose which version to keep
                    for those entries.
                  </p>
                  <label className="flex cursor-pointer items-start gap-2">
                    <input
                      type="radio"
                      name="import-conflict"
                      className="mt-0.5 accent-primary"
                      checked={importConflict === 'keep-local'}
                      onChange={() => setImportConflict('keep-local')}
                    />
                    <span>Keep this browser’s copy for conflicting IDs</span>
                  </label>
                  <label className="flex cursor-pointer items-start gap-2">
                    <input
                      type="radio"
                      name="import-conflict"
                      className="mt-0.5 accent-primary"
                      checked={importConflict === 'use-imported'}
                      onChange={() => setImportConflict('use-imported')}
                    />
                    <span>Use the imported copy for conflicting IDs</span>
                  </label>
                </fieldset>
              ) : null}

              <p className="text-xs text-muted-foreground">
                A one-time backup of your current library is written to localStorage before applying the import. If
                saving fails, the previous data is restored automatically when possible.
              </p>
            </div>

            <div className="mt-auto flex flex-col-reverse gap-2 border-t border-border pt-3 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" onClick={closeImportDialog}>
                Cancel
              </Button>
              <Button type="button" onClick={handleConfirmImport}>
                Import
              </Button>
            </div>
          </div>
        ) : null}
      </dialog>
    </div>
  );
};
