/**
 * Canonical prompt shape and localStorage persistence helpers for the prompt library.
 */

import {
  estimateTokens,
  type MetadataObject,
} from '@/lib/prompt-metadata';

export const PROMPT_LIBRARY_STORAGE_KEY = 'prompt-library.prompts.v2';
export const PROMPT_LIBRARY_LEGACY_STORAGE_KEY = 'prompt-library.prompts.v1';

export interface StoredPrompt {
  id: string;
  title: string;
  content: string;
  createdAt: number;
  metadata: MetadataObject;
  promptIsCode: boolean;
  isFavorite: boolean;
  effectivenessRating: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function isMetadataObject(value: unknown): value is MetadataObject {
  if (!isRecord(value)) return false;
  const te = value.tokenEstimate;
  if (!isRecord(te)) return false;
  const conf = te.confidence;
  if (conf !== 'high' && conf !== 'medium' && conf !== 'low') return false;
  return (
    typeof value.model === 'string' &&
    typeof value.createdAt === 'string' &&
    typeof value.updatedAt === 'string' &&
    typeof te.min === 'number' &&
    typeof te.max === 'number'
  );
}

function migratedMetadata(content: string, createdAtMs: number): MetadataObject {
  const iso = new Date(createdAtMs).toISOString();
  try {
    return {
      model: '(migrated)',
      createdAt: iso,
      updatedAt: iso,
      tokenEstimate: estimateTokens(content, false),
    };
  } catch {
    return {
      model: '(migrated)',
      createdAt: iso,
      updatedAt: iso,
      tokenEstimate: { min: 0, max: 0, confidence: 'high' },
    };
  }
}

export const safeParseStoredPrompts = (raw: string | null): StoredPrompt[] => {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p) => {
        if (!p || typeof p !== 'object') return false;
        const maybe = p as Record<string, unknown>;
        return (
          typeof maybe.id === 'string' &&
          typeof maybe.title === 'string' &&
          typeof maybe.content === 'string' &&
          typeof maybe.createdAt === 'number'
        );
      })
      .map((p): StoredPrompt => {
        const maybe = p as Record<string, unknown>;
        const isFavorite = typeof maybe.isFavorite === 'boolean' ? maybe.isFavorite : false;
        const promptIsCode = typeof maybe.promptIsCode === 'boolean' ? maybe.promptIsCode : false;
        let effectivenessRating = 0;
        if (typeof maybe.effectivenessRating === 'number' && Number.isInteger(maybe.effectivenessRating)) {
          if (maybe.effectivenessRating >= 0 && maybe.effectivenessRating <= 5) {
            effectivenessRating = maybe.effectivenessRating;
          }
        }
        const content = maybe.content as string;
        const createdAt = maybe.createdAt as number;
        let metadata: MetadataObject;
        if (isMetadataObject(maybe.metadata)) {
          metadata = maybe.metadata;
        } else {
          metadata = migratedMetadata(content, createdAt);
        }
        try {
          metadata = {
            ...metadata,
            tokenEstimate: estimateTokens(content, promptIsCode),
          };
        } catch {
          /* keep stored tokenEstimate */
        }
        return {
          id: maybe.id as string,
          title: maybe.title as string,
          content,
          createdAt,
          metadata,
          promptIsCode,
          isFavorite,
          effectivenessRating,
        };
      })
      .sort(
        (a, b) =>
          new Date(b.metadata.createdAt).getTime() - new Date(a.metadata.createdAt).getTime(),
      );
  } catch {
    return [];
  }
};

export const readStoredPromptsFromLocalStorage = (): StoredPrompt[] => {
  if (typeof window === 'undefined') return [];
  let raw: string | null = localStorage.getItem(PROMPT_LIBRARY_STORAGE_KEY);
  if (raw === null) raw = localStorage.getItem(PROMPT_LIBRARY_LEGACY_STORAGE_KEY);
  return safeParseStoredPrompts(raw);
};

export const serializeStoredPrompts = (prompts: StoredPrompt[]): string =>
  JSON.stringify(prompts);
