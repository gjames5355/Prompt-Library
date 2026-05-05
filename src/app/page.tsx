import { ModeToggle } from '@/components/mode-toggle';

import { PromptLibrary } from './prompt-library';

export default function Home() {
  return (
    <div className="min-h-dvh bg-background">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-10 sm:px-6">
        <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <h1 className="text-2xl font-semibold tracking-tight">Prompt Library</h1>
            <p className="text-sm text-muted-foreground">
              Save prompts locally, search quickly, and delete what you don’t need.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <a
              href="https://ui.shadcn.com/"
              target="_blank"
              rel="noreferrer"
              className="text-sm text-muted-foreground hover:text-foreground"
            >
              shadcn/ui
            </a>
            <ModeToggle />
          </div>
        </header>

        <main className="flex-1">
          <PromptLibrary />
        </main>
      </div>
    </div>
  );
}
