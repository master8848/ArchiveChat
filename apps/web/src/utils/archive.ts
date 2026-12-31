import type { Project } from '../types';
import type { Chat } from '../types/vault';
import type { ArchiveMark, ArchiveMarkKind } from '../types/library';

export function archiveFolderRef(source: string, projectName: string): string {
  return `${source}::${projectName}`;
}

export function archiveMarkKey(kind: ArchiveMarkKind, ref: string): string {
  return `${kind}:${ref}`;
}

export function buildArchiveMarkSet(marks: ArchiveMark[]): Set<string> {
  return new Set(marks.map((mark) => archiveMarkKey(mark.kind, mark.ref)));
}

export function isArchiveMarked(
  marks: ArchiveMark[] | Set<string>,
  kind: ArchiveMarkKind,
  ref: string,
): boolean {
  const key = archiveMarkKey(kind, ref);
  return marks instanceof Set ? marks.has(key) : buildArchiveMarkSet(marks).has(key);
}

/**
 * Archive marks cover whole providers, folders (source + project name) and
 * projects (project id). A chat is excluded from the explorer when any of
 * those marks applies to it.
 */
export function isChatHiddenByArchive(
  chat: Pick<Chat, 'source' | 'project_name'>,
  marks: ArchiveMark[],
  projects: Project[] = [],
): boolean {
  if (!marks || marks.length === 0) return false;
  const markSet = buildArchiveMarkSet(marks);
  if (markSet.has(archiveMarkKey('provider', chat.source))) return true;
  if (markSet.has(archiveMarkKey('folder', archiveFolderRef(chat.source, chat.project_name)))) {
    return true;
  }
  if (projects.length > 0) {
    for (const project of projects) {
      if (project.name !== chat.project_name) continue;
      if (markSet.has(archiveMarkKey('project', project.id))) return true;
    }
  }
  return false;
}
