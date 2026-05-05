'use client';

import * as React from 'react';

import type { MetadataObject, TokenConfidence } from '@/lib/prompt-metadata';

const confidenceStyles: Record<TokenConfidence, string> = {
  high: 'text-green-600 dark:text-green-400',
  medium: 'text-amber-600 dark:text-amber-400',
  low: 'text-red-600 dark:text-red-400',
};

const confidenceLabels: Record<TokenConfidence, string> = {
  high: 'High confidence',
  medium: 'Medium confidence',
  low: 'Low confidence',
};

function formatHumanTimestamp(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    return iso;
  }
}

export interface PromptMetadataPanelProps {
  metadata: MetadataObject;
  className?: string;
}

/**
 * Displays model, human-readable timestamps, and color-coded token estimate (HTML/CSS via Tailwind).
 */
export const PromptMetadataPanel: React.FC<PromptMetadataPanelProps> = ({ metadata, className }) => {
  const { min, max, confidence } = metadata.tokenEstimate;
  const confClass = confidenceStyles[confidence];

  return (
    <div
      className={['rounded-md border border-border/80 bg-muted/40 px-3 py-2 text-xs', className].filter(Boolean).join(' ')}
      data-metadata-panel
    >
      <dl className="grid gap-2 sm:grid-cols-2">
        <div className="space-y-0.5">
          <dt className="font-medium text-muted-foreground">Model</dt>
          <dd className="font-medium text-foreground">{metadata.model}</dd>
        </div>
        <div className="space-y-0.5 sm:text-right">
          <dt className="font-medium text-muted-foreground">Tokens (est.)</dt>
          <dd className={['font-medium tabular-nums', confClass].join(' ')}>
            {min.toLocaleString()} – {max.toLocaleString()}{' '}
            <span className="font-normal opacity-90">({confidenceLabels[confidence]})</span>
          </dd>
        </div>
        <div className="space-y-0.5 sm:col-span-2">
          <dt className="font-medium text-muted-foreground">Created</dt>
          <dd className="text-foreground/90">{formatHumanTimestamp(metadata.createdAt)}</dd>
        </div>
        <div className="space-y-0.5 sm:col-span-2">
          <dt className="font-medium text-muted-foreground">Updated</dt>
          <dd className="text-foreground/90">{formatHumanTimestamp(metadata.updatedAt)}</dd>
        </div>
      </dl>
    </div>
  );
};
