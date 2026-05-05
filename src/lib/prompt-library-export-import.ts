/**
 * Export / import JSON format and operations for the prompt library.
 */

import { isValidIso8601UtcMs } from '@/lib/prompt-metadata';
import {
  isMetadataObject,
  type StoredPrompt,
  PROMPT_LIBRARY_STORAGE_KEY,
  safeParseStoredPrompts,
  serializeStoredPrompts,
} from '@/lib/stored-prompts';

/** Schema version stored in export files; bump when breaking changes require migration. */
export const PROMPT_LIBRARY_EXPORT_FORMAT_VERSION = 1;

export const PROMPT_LIBRARY_IMPORT_BACKUP_KEY = 'prompt-library.pre-import-backup.v1';

export interface PromptLibraryExportStatistics {
  totalPrompts: number;
  /** Mean effectiveness rating (1–5) among prompts with a non-zero rating; null if none rated. */
  averageRating: number | null;
  /** Model string with highest count; null if library empty. */
  mostUsedModel: string | null;
}

export interface PromptLibraryExportDocument {
  formatVersion: number;
  /** ISO 8601 UTC when the export was generated. */
  exportedAt: string;
  statistics: PromptLibraryExportStatistics;
  prompts: StoredPrompt[];
}

export interface ImportBackupPayload {
  savedAt: string;
  storageKey: string;
  /** Raw JSON array string as stored under `storageKey`. */
  data: string;
}

export type ImportMergeConflictResolution = 'keep-local' | 'use-imported';

export interface ImportApplyOptions {
  mode: 'replace-all' | 'merge';
  /** Required when `mode === 'merge'` and there are overlapping IDs. */
  onConflict?: ImportMergeConflictResolution;
}

export interface ImportApplySuccess {
  ok: true;
  prompts: StoredPrompt[];
}

export interface ImportApplyFailure {
  ok: false;
  errors: string[];
}

export type ImportApplyResult = ImportApplySuccess | ImportApplyFailure;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function mostUsedModelFromPrompts(prompts: StoredPrompt[]): string | null {
  if (prompts.length === 0) return null;
  const counts = new Map<string, number>();
  for (const p of prompts) {
    const m = p.metadata.model.trim() || '(unknown)';
    counts.set(m, (counts.get(m) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = -1;
  for (const [model, c] of counts) {
    if (c > bestCount || (c === bestCount && best !== null && model < best)) {
      best = model;
      bestCount = c;
    }
  }
  return best;
}

export function computeExportStatistics(prompts: StoredPrompt[]): PromptLibraryExportStatistics {
  const totalPrompts = prompts.length;
  const rated = prompts.filter((p) => p.effectivenessRating > 0);
  const averageRating =
    rated.length === 0
      ? null
      : Math.round((rated.reduce((s, p) => s + p.effectivenessRating, 0) / rated.length) * 100) /
        100;
  return {
    totalPrompts,
    averageRating,
    mostUsedModel: mostUsedModelFromPrompts(prompts),
  };
}

/** Validates one prompt for round-trip safety (export/import integrity). */
export function validateStoredPromptIntegrity(p: unknown, index: number): string[] {
  const errors: string[] = [];
  const prefix = `prompts[${index}]`;
  if (!isRecord(p)) {
    return [`${prefix}: must be an object`];
  }
  if (typeof p.id !== 'string' || p.id.trim().length === 0) {
    errors.push(`${prefix}.id: must be a non-empty string`);
  }
  if (typeof p.title !== 'string') errors.push(`${prefix}.title: must be a string`);
  if (typeof p.content !== 'string') errors.push(`${prefix}.content: must be a string`);
  if (typeof p.createdAt !== 'number' || !Number.isFinite(p.createdAt)) {
    errors.push(`${prefix}.createdAt: must be a finite number`);
  }
  if (typeof p.promptIsCode !== 'boolean') {
    errors.push(`${prefix}.promptIsCode: must be a boolean`);
  }
  if (typeof p.isFavorite !== 'boolean') {
    errors.push(`${prefix}.isFavorite: must be a boolean`);
  }
  if (
    typeof p.effectivenessRating !== 'number' ||
    !Number.isInteger(p.effectivenessRating) ||
    p.effectivenessRating < 0 ||
    p.effectivenessRating > 5
  ) {
    errors.push(`${prefix}.effectivenessRating: must be an integer from 0 to 5`);
  }
  if (!isMetadataObject(p.metadata)) {
    errors.push(`${prefix}.metadata: invalid metadata shape`);
  } else {
    const m = p.metadata;
    if (!isValidIso8601UtcMs(m.createdAt)) {
      errors.push(`${prefix}.metadata.createdAt: invalid ISO 8601 UTC with ms`);
    }
    if (!isValidIso8601UtcMs(m.updatedAt)) {
      errors.push(`${prefix}.metadata.updatedAt: invalid ISO 8601 UTC with ms`);
    }
  }
  return errors;
}

export function collectImportPromptValidationErrors(prompts: unknown): string[] {
  if (!Array.isArray(prompts)) return ['`prompts` must be an array'];
  const errors: string[] = [];
  for (let i = 0; i < prompts.length; i += 1) {
    errors.push(...validateStoredPromptIntegrity(prompts[i], i));
  }
  const ids = new Set<string>();
  for (let i = 0; i < prompts.length; i += 1) {
    const item = prompts[i];
    if (!isRecord(item) || typeof item.id !== 'string') continue;
    if (ids.has(item.id)) errors.push(`Duplicate id in import file: "${item.id}"`);
    ids.add(item.id);
  }
  return errors;
}

export function buildExportDocument(prompts: StoredPrompt[]): PromptLibraryExportDocument {
  const integrityErrors = prompts.flatMap((p, i) => validateStoredPromptIntegrity(p, i));
  if (integrityErrors.length > 0) {
    throw new Error(`Export validation failed:\n${integrityErrors.join('\n')}`);
  }
  const exportedAt = new Date().toISOString();
  return {
    formatVersion: PROMPT_LIBRARY_EXPORT_FORMAT_VERSION,
    exportedAt,
    statistics: computeExportStatistics(prompts),
    prompts: prompts.map((p) => ({ ...p, metadata: { ...p.metadata } })),
  };
}

export function exportDocumentToJsonString(doc: PromptLibraryExportDocument): string {
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/** Safe segment for download filenames (ASCII-ish, no path separators). */
export function slugifyExportFilenameBase(raw: string, maxLength = 48): string {
  const trimmed = raw.trim().toLowerCase();
  const slug = trimmed
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/-+/g, '-')
    .replace(/^-+/, '')
    .replace(/-+$/, '');
  if (slug.length === 0) return 'prompt';
  return slug.length <= maxLength ? slug : slug.slice(0, maxLength).replaceAll(/-+$/g, '') || 'prompt';
}

/** Same schema as a full library export, with `prompts` length 1 — compatible with import. */
export function exportSinglePromptDownload(prompt: StoredPrompt): void {
  const doc = buildExportDocument([prompt]);
  const base = `prompt-export-${slugifyExportFilenameBase(prompt.title)}`;
  downloadPromptLibraryExport(doc, base);
}

export function downloadPromptLibraryExport(
  doc: PromptLibraryExportDocument,
  filenameBase = 'prompt-library-export',
): void {
  const json = exportDocumentToJsonString(doc);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const stamp = new Date().toISOString().replaceAll(/[:.]/g, '-');
  const filename = `${filenameBase}-${stamp}.json`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const MIN_IMPORT_FORMAT_VERSION = 1;
const MAX_SUPPORTED_IMPORT_FORMAT_VERSION = PROMPT_LIBRARY_EXPORT_FORMAT_VERSION;

export function parsePromptLibraryImportJson(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch (e) {
    throw new Error(e instanceof Error ? `Invalid JSON: ${e.message}` : 'Invalid JSON');
  }
}

export interface ValidateImportDocumentResultOk {
  ok: true;
  document: PromptLibraryExportDocument;
}

export interface ValidateImportDocumentResultErr {
  ok: false;
  errors: string[];
}

export type ValidateImportDocumentResult =
  | ValidateImportDocumentResultOk
  | ValidateImportDocumentResultErr;

export function validateImportExportDocument(value: unknown): ValidateImportDocumentResult {
  const errors: string[] = [];
  if (!isRecord(value)) {
    return { ok: false, errors: ['Root value must be a JSON object'] };
  }
  if (typeof value.formatVersion !== 'number' || !Number.isInteger(value.formatVersion)) {
    errors.push('`formatVersion` must be an integer');
  } else if (
    value.formatVersion < MIN_IMPORT_FORMAT_VERSION ||
    value.formatVersion > MAX_SUPPORTED_IMPORT_FORMAT_VERSION
  ) {
    errors.push(
      `Unsupported formatVersion ${value.formatVersion} (supported: ${MIN_IMPORT_FORMAT_VERSION}–${MAX_SUPPORTED_IMPORT_FORMAT_VERSION})`,
    );
  }
  if (typeof value.exportedAt !== 'string' || !isValidIso8601UtcMs(value.exportedAt)) {
    errors.push('`exportedAt` must be a valid ISO 8601 UTC string with milliseconds');
  }
  if (!isRecord(value.statistics)) {
    errors.push('`statistics` must be an object');
  } else {
    const s = value.statistics;
    if (typeof s.totalPrompts !== 'number' || !Number.isInteger(s.totalPrompts) || s.totalPrompts < 0) {
      errors.push('`statistics.totalPrompts` must be a non-negative integer');
    }
    if (s.averageRating !== null && (typeof s.averageRating !== 'number' || Number.isNaN(s.averageRating))) {
      errors.push('`statistics.averageRating` must be a number or null');
    }
    if (s.mostUsedModel !== null && typeof s.mostUsedModel !== 'string') {
      errors.push('`statistics.mostUsedModel` must be a string or null');
    }
  }
  const promptErrors = collectImportPromptValidationErrors(value.prompts);
  errors.push(...promptErrors);

  if (errors.length > 0) return { ok: false, errors };

  return { ok: true, document: value as unknown as PromptLibraryExportDocument };
}

export function getDuplicateIdsBetween(existing: StoredPrompt[], imported: StoredPrompt[]): string[] {
  const existingIds = new Set(existing.map((p) => p.id));
  return imported.filter((p) => existingIds.has(p.id)).map((p) => p.id);
}

export function findDuplicateIdsWithinImport(imported: StoredPrompt[]): string[] {
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const p of imported) {
    if (seen.has(p.id)) duplicates.push(p.id);
    else seen.add(p.id);
  }
  return duplicates;
}

export function applyImportToPrompts(
  existing: StoredPrompt[],
  imported: StoredPrompt[],
  options: ImportApplyOptions,
): ImportApplyResult {
  const perItemErrors = imported.flatMap((p, i) => validateStoredPromptIntegrity(p, i));
  if (perItemErrors.length > 0) {
    return { ok: false, errors: perItemErrors };
  }
  const internalDupIds = findDuplicateIdsWithinImport(imported);
  if (internalDupIds.length > 0) {
    return {
      ok: false,
      errors: internalDupIds.map((id) => `Duplicate id in import file: "${id}"`),
    };
  }

  if (options.mode === 'replace-all') {
    return { ok: true, prompts: normalizeSort(imported.map(clonePrompt)) };
  }

  const duplicateIds = new Set(getDuplicateIdsBetween(existing, imported));
  if (duplicateIds.size > 0 && !options.onConflict) {
    return {
      ok: false,
      errors: [
        'Import merge has duplicate IDs with the current library; choose conflict resolution (keep-local or use-imported).',
      ],
    };
  }

  const importById = new Map(imported.map((p) => [p.id, clonePrompt(p)]));
  const usedImportIds = new Set<string>();
  const merged: StoredPrompt[] = [];

  for (const local of existing) {
    const incoming = importById.get(local.id);
    if (!incoming) {
      merged.push(clonePrompt(local));
      continue;
    }
    usedImportIds.add(local.id);
    if (options.onConflict === 'use-imported') merged.push(incoming);
    else merged.push(clonePrompt(local));
  }

  for (const p of imported) {
    if (!usedImportIds.has(p.id)) merged.push(clonePrompt(p));
  }

  return { ok: true, prompts: normalizeSort(merged) };
}

function clonePrompt(p: StoredPrompt): StoredPrompt {
  return {
    ...p,
    metadata: { ...p.metadata, tokenEstimate: { ...p.metadata.tokenEstimate } },
  };
}

function normalizeSort(prompts: StoredPrompt[]): StoredPrompt[] {
  return [...prompts].sort(
    (a, b) => new Date(b.metadata.createdAt).getTime() - new Date(a.metadata.createdAt).getTime(),
  );
}

export function writeImportBackupToLocalStorage(rawCurrentLibraryJson: string): void {
  const payload: ImportBackupPayload = {
    savedAt: new Date().toISOString(),
    storageKey: PROMPT_LIBRARY_STORAGE_KEY,
    data: rawCurrentLibraryJson,
  };
  localStorage.setItem(PROMPT_LIBRARY_IMPORT_BACKUP_KEY, JSON.stringify(payload));
}

export function readImportBackupFromLocalStorage(): ImportBackupPayload | null {
  const raw = localStorage.getItem(PROMPT_LIBRARY_IMPORT_BACKUP_KEY);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    if (typeof parsed.savedAt !== 'string' || typeof parsed.storageKey !== 'string' || typeof parsed.data !== 'string') {
      return null;
    }
    return parsed as unknown as ImportBackupPayload;
  } catch {
    return null;
  }
}

export function restoreFromImportBackup(): { ok: true; prompts: StoredPrompt[] } | { ok: false; errors: string[] } {
  const backup = readImportBackupFromLocalStorage();
  if (!backup) return { ok: false, errors: ['No import backup found in localStorage'] };
  try {
    localStorage.setItem(backup.storageKey, backup.data);
    const prompts = safeParseStoredPrompts(backup.data);
    return { ok: true, prompts };
  } catch (e) {
    return {
      ok: false,
      errors: [e instanceof Error ? e.message : 'Failed to restore backup to localStorage'],
    };
  }
}

export type CommitImportedPromptsResult =
  | { ok: true }
  | {
      ok: false;
      errors: string[];
      /** If set, localStorage was rolled back to this JSON string for the library key. */
      rolledBackTo?: string;
    };

/**
 * Writes merged prompts to localStorage after creating a backup of the current serialized library.
 * On `setItem` failure, attempts to restore the previous value from backup payload in memory.
 */
export function commitImportedPromptsWithBackup(
  currentSerializedLibrary: string,
  nextPrompts: StoredPrompt[],
): CommitImportedPromptsResult {
  const nextRaw = serializeStoredPrompts(nextPrompts);
  let backupWritten = false;
  try {
    writeImportBackupToLocalStorage(currentSerializedLibrary);
    backupWritten = true;
    localStorage.setItem(PROMPT_LIBRARY_STORAGE_KEY, nextRaw);
    return { ok: true };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const errors = [`Could not save imported library: ${msg}`];
    if (backupWritten) {
      try {
        localStorage.setItem(PROMPT_LIBRARY_STORAGE_KEY, currentSerializedLibrary);
        errors.push('Previous library data was restored from the pre-import backup.');
        return { ok: false, errors, rolledBackTo: currentSerializedLibrary };
      } catch (restoreErr) {
        errors.push(
          restoreErr instanceof Error
            ? `Critical: restore failed: ${restoreErr.message}`
            : 'Critical: restore failed.',
        );
        return { ok: false, errors };
      }
    }
    return { ok: false, errors };
  }
}
