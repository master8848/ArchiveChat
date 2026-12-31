import { useMemo, type ReactNode } from 'react';
import {
  Archive,
  Folder,
  RotateCcw,
  SlidersHorizontal,
  Undo2,
} from 'lucide-react';
import type { Project } from '../../types';
import type { Chat, SourcePlatform } from '../../types/vault';
import type { ArchiveMark, ArchiveMarkKind } from '../../types/library';
import {
  archiveFolderRef,
  archiveMarkKey,
  buildArchiveMarkSet,
} from '../../utils/archive';
import { SOURCE_LABELS } from '../../utils/format';
import { SourceIcon } from '../ui/source-icon';
import { Button } from '../ui/button';
import { AnalyticsPanel } from './AnalyticsPanel';

export interface ControlScreenProps {
  chats: Chat[];
  projects: Project[];
  archiveMarks: ArchiveMark[];
  onSetArchiveMark: (
    kind: ArchiveMarkKind,
    ref: string,
    archived: boolean,
  ) => void | Promise<void>;
  onToggleChatHidden: (chatId: string) => void | Promise<void>;
}

type ProviderRow = {
  source: SourcePlatform;
  label: string;
  count: number;
};

type FolderRow = {
  source: SourcePlatform;
  projectName: string;
  ref: string;
  count: number;
};

function ArchiveButton({
  archived,
  onClick,
  testId,
}: {
  archived: boolean;
  onClick: () => void;
  testId: string;
}) {
  return (
    <Button
      type="button"
      variant={archived ? 'outline' : 'ghost'}
      size="xs"
      onClick={onClick}
      data-testid={testId}
      aria-label={archived ? 'Unarchive' : 'Archive'}
      className="h-7 gap-1.5 rounded-md px-2 text-[11px]"
    >
      {archived ? (
        <>
          <Undo2 className="h-3 w-3" />
          Unarchive
        </>
      ) : (
        <>
          <Archive className="h-3 w-3" />
          Archive
        </>
      )}
    </Button>
  );
}

function SectionCard({
  title,
  description,
  count,
  testId,
  children,
}: {
  title: string;
  description?: string;
  count?: number;
  testId: string;
  children: ReactNode;
}) {
  return (
    <section
      data-testid={testId}
      className="rounded-xl border border-border bg-card p-4 shadow-xs"
    >
      <header className="mb-3 flex items-baseline justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-display text-sm font-semibold text-foreground">{title}</h2>
          {description && (
            <p className="mt-0.5 text-[11px] text-muted-foreground">{description}</p>
          )}
        </div>
        {typeof count === 'number' && (
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
            {count}
          </span>
        )}
      </header>
      {children}
    </section>
  );
}

function EmptyRow({ text }: { text: string }) {
  return <p className="px-1 py-2 text-xs text-muted-foreground">{text}</p>;
}

export function ControlScreen({
  chats,
  projects,
  archiveMarks,
  onSetArchiveMark,
  onToggleChatHidden,
}: ControlScreenProps) {
  const markSet = useMemo(() => buildArchiveMarkSet(archiveMarks), [archiveMarks]);

  const providerRows = useMemo<ProviderRow[]>(() => {
    const counts = new Map<SourcePlatform, number>();
    for (const chat of chats) {
      if (chat.trashed) continue;
      counts.set(chat.source, (counts.get(chat.source) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([source, count]) => ({
        source,
        label: SOURCE_LABELS[source] ?? source,
        count,
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [chats]);

  const folderRows = useMemo<FolderRow[]>(() => {
    const counts = new Map<string, FolderRow>();
    for (const chat of chats) {
      if (chat.trashed) continue;
      const projectName = chat.project_name;
      const ref = archiveFolderRef(chat.source, projectName);
      const key = `${chat.source}::${projectName}`;
      const existing = counts.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(key, {
          source: chat.source,
          projectName,
          ref,
          count: 1,
        });
      }
    }
    return Array.from(counts.values()).sort((a, b) => {
      const sourceDelta = (SOURCE_LABELS[a.source] ?? a.source).localeCompare(
        SOURCE_LABELS[b.source] ?? b.source,
      );
      return sourceDelta !== 0 ? sourceDelta : a.projectName.localeCompare(b.projectName);
    });
  }, [chats]);

  const archivedChats = useMemo(
    () => chats.filter((chat) => chat.hidden && !chat.trashed),
    [chats],
  );

  const restoreMark = (mark: ArchiveMark) => {
    void onSetArchiveMark(mark.kind, mark.ref, false);
  };

  return (
    <div
      data-testid="control-screen"
      className="min-h-full bg-[var(--cv-canvas)] px-6 py-8"
    >
      <div className="mx-auto w-full max-w-4xl space-y-5">
        <header className="flex items-center gap-2.5">
          <SlidersHorizontal className="h-5 w-5 text-foreground" />
          <div>
            <h1 className="font-display text-lg font-semibold text-foreground">Control</h1>
            <p className="text-xs text-muted-foreground">
              Archive providers, folders and projects, or restore archived chats.
            </p>
          </div>
        </header>

        <SectionCard
          title="Providers"
          description="Archive an entire source to hide it from the explorer."
          count={providerRows.length}
          testId="control-section-providers"
        >
          {providerRows.length === 0 ? (
            <EmptyRow text="No providers with chats yet." />
          ) : (
            <ul className="divide-y divide-border/60">
              {providerRows.map((row) => {
                const archived = markSet.has(archiveMarkKey('provider', row.source));
                return (
                  <li
                    key={row.source}
                    data-testid={`control-provider-${row.source}`}
                    className="flex items-center justify-between gap-3 py-2"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <SourceIcon source={row.source} className="h-4 w-4 shrink-0" />
                      <span className="truncate text-xs font-medium text-foreground">
                        {row.label}
                      </span>
                      <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                        {row.count}
                      </span>
                    </span>
                    <ArchiveButton
                      archived={archived}
                      testId={`control-archive-provider-${row.source}`}
                      onClick={() =>
                        void onSetArchiveMark('provider', row.source, !archived)
                      }
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          title="Folders"
          description="Archive a folder within a provider."
          count={folderRows.length}
          testId="control-section-folders"
        >
          {folderRows.length === 0 ? (
            <EmptyRow text="No folders yet." />
          ) : (
            <ul className="divide-y divide-border/60">
              {folderRows.map((row) => {
                const archived = markSet.has(archiveMarkKey('folder', row.ref));
                return (
                  <li
                    key={row.ref}
                    data-testid={`control-folder-${row.ref}`}
                    className="flex items-center justify-between gap-3 py-2"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Folder className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="truncate text-xs font-medium text-foreground">
                        {row.projectName.trim() || 'No project'}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                        {SOURCE_LABELS[row.source] ?? row.source}
                      </span>
                      <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                        {row.count}
                      </span>
                    </span>
                    <ArchiveButton
                      archived={archived}
                      testId={`control-archive-folder-${row.ref}`}
                      onClick={() => void onSetArchiveMark('folder', row.ref, !archived)}
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          title="Projects"
          description="Vault projects and their worktrees."
          count={projects.length}
          testId="control-section-projects"
        >
          {projects.length === 0 ? (
            <EmptyRow text="No vault projects yet." />
          ) : (
            <ul className="divide-y divide-border/60">
              {projects.map((project) => {
                const archived = markSet.has(archiveMarkKey('project', project.id));
                return (
                  <li
                    key={project.id}
                    data-testid={`control-project-${project.id}`}
                    className="flex items-center justify-between gap-3 py-2"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-medium text-foreground">
                        {project.name || project.id}
                      </span>
                      <span className="block truncate font-mono text-[10px] text-muted-foreground">
                        {project.worktree || project.id}
                      </span>
                    </span>
                    <ArchiveButton
                      archived={archived}
                      testId={`control-archive-project-${project.id}`}
                      onClick={() => void onSetArchiveMark('project', project.id, !archived)}
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          title="Archived"
          description="Archive marks and individually archived chats."
          count={archiveMarks.length + archivedChats.length}
          testId="control-section-archived"
        >
          <div className="space-y-4">
            <div>
              <h3 className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                Archive marks
              </h3>
              {archiveMarks.length === 0 ? (
                <EmptyRow text="No archived providers, folders or projects." />
              ) : (
                <ul className="divide-y divide-border/60">
                  {archiveMarks.map((mark) => (
                    <li
                      key={`${mark.kind}:${mark.ref}`}
                      data-testid={`control-mark-${mark.kind}:${mark.ref}`}
                      className="flex items-center justify-between gap-3 py-2"
                    >
                      <span className="min-w-0">
                        <span className="mr-1.5 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] uppercase text-muted-foreground">
                          {mark.kind}
                        </span>
                        <span className="truncate text-xs text-foreground">{mark.ref}</span>
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        data-testid={`control-restore-mark-${mark.kind}:${mark.ref}`}
                        onClick={() => restoreMark(mark)}
                        className="h-7 gap-1.5 rounded-md px-2 text-[11px]"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Restore
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <h3 className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                Archived chats
              </h3>
              {archivedChats.length === 0 ? (
                <EmptyRow text="No archived chats." />
              ) : (
                <ul className="divide-y divide-border/60">
                  {archivedChats.map((chat) => (
                    <li
                      key={chat.chat_id}
                      data-testid={`control-archived-chat-${chat.chat_id}`}
                      className="flex items-center justify-between gap-3 py-2"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <SourceIcon source={chat.source} className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate text-xs text-foreground">{chat.title}</span>
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        data-testid={`control-unarchive-chat-${chat.chat_id}`}
                        onClick={() => void onToggleChatHidden(chat.chat_id)}
                        className="h-7 gap-1.5 rounded-md px-2 text-[11px]"
                      >
                        <Undo2 className="h-3 w-3" />
                        Unarchive
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </SectionCard>

        <section
          data-testid="control-section-analytics"
          className="rounded-xl border border-border bg-card p-4 shadow-xs"
        >
          <AnalyticsPanel />
        </section>
      </div>
    </div>
  );
}
