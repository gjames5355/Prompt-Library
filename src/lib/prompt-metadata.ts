/**
 * Browser-safe prompt metadata helpers (no external token libraries).
 * Dates are stored as ISO 8601 UTC with milliseconds: YYYY-MM-DDTHH:mm:ss.sssZ
 */

export type TokenConfidence = 'high' | 'medium' | 'low';

export interface TokenEstimate {
  min: number;
  max: number;
  confidence: TokenConfidence;
}

export interface MetadataObject {
  model: string;
  createdAt: string;
  updatedAt: string;
  tokenEstimate: TokenEstimate;
}

const ISO_8601_MS_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const MAX_MODEL_LENGTH = 100;

function assertNonEmptyString(value: unknown, name: string): asserts value is string {
  if (typeof value !== 'string') {
    throw new Error(`${name} must be a string`);
  }
}

function countWords(text: string): number {
  const t = text.trim();
  if (t.length === 0) return 0;
  return t.split(/\s+/).length;
}

function confidenceFromEstimate(min: number, max: number): TokenConfidence {
  const representative = (min + max) / 2;
  if (representative < 1000) return 'high';
  if (representative <= 5000) return 'medium';
  return 'low';
}

export function isValidIso8601UtcMs(value: string): boolean {
  if (typeof value !== 'string' || !ISO_8601_MS_UTC.test(value)) return false;
  const ms = Date.parse(value);
  return !Number.isNaN(ms);
}

function assertValidIso8601UtcMs(value: string, label: string): void {
  if (!isValidIso8601UtcMs(value)) {
    throw new Error(
      `${label} must be a valid ISO 8601 UTC string with milliseconds (YYYY-MM-DDTHH:mm:ss.sssZ)`,
    );
  }
}

function assertModelName(modelName: string): void {
  assertNonEmptyString(modelName, 'modelName');
  const trimmed = modelName.trim();
  if (trimmed.length === 0) {
    throw new Error('modelName must be a non-empty string');
  }
  if (trimmed.length > MAX_MODEL_LENGTH) {
    throw new Error(`modelName must be at most ${MAX_MODEL_LENGTH} characters`);
  }
}

/**
 * Base: min = 0.75 × word count, max = 0.25 × character count.
 * If isCode, both are multiplied by 1.3.
 */
export function estimateTokens(text: string, isCode: boolean): TokenEstimate {
  assertNonEmptyString(text, 'text');
  if (typeof isCode !== 'boolean') {
    throw new Error('isCode must be a boolean');
  }

  const wordCount = countWords(text);
  const charCount = text.length;

  let min = 0.75 * wordCount;
  let max = 0.25 * charCount;

  if (isCode) {
    min *= 1.3;
    max *= 1.3;
  }

  min = Math.round(min * 100) / 100;
  max = Math.round(max * 100) / 100;

  return {
    min,
    max,
    confidence: confidenceFromEstimate(min, max),
  };
}

function nowIsoUtcMs(): string {
  return new Date().toISOString();
}

/**
 * Builds metadata for a new prompt: validates model name, sets createdAt/updatedAt, estimates tokens.
 */
export function trackModel(modelName: string, content: string): MetadataObject {
  assertModelName(modelName);
  assertNonEmptyString(content, 'content');
  if (content.trim().length === 0) {
    throw new Error('content must be a non-empty string');
  }

  const model = modelName.trim();
  const createdAt = nowIsoUtcMs();
  const updatedAt = createdAt;

  const tokenEstimate = estimateTokens(content, false);

  return {
    model,
    createdAt,
    updatedAt,
    tokenEstimate,
  };
}

/**
 * Sets updatedAt to the current time. Validates createdAt and that updatedAt >= createdAt.
 */
export function updateTimestamps(metadata: MetadataObject): MetadataObject {
  if (!metadata || typeof metadata !== 'object') {
    throw new Error('metadata must be a MetadataObject');
  }
  assertNonEmptyString(metadata.model, 'metadata.model');
  if (metadata.model.trim().length === 0 || metadata.model.length > MAX_MODEL_LENGTH) {
    throw new Error(`metadata.model must be a non-empty string at most ${MAX_MODEL_LENGTH} characters`);
  }

  assertValidIso8601UtcMs(metadata.createdAt, 'metadata.createdAt');
  assertValidIso8601UtcMs(metadata.updatedAt, 'metadata.updatedAt');

  const createdMs = Date.parse(metadata.createdAt);
  const nextUpdatedAt = nowIsoUtcMs();
  const nextUpdatedMs = Date.parse(nextUpdatedAt);

  if (nextUpdatedMs < createdMs) {
    throw new Error('updatedAt would be before createdAt; cannot update timestamps');
  }

  return {
    ...metadata,
    updatedAt: nextUpdatedAt,
  };
}
