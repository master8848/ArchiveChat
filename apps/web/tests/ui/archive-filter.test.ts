import { describe, expect, test } from 'bun:test';
import {
  archiveFolderRef,
  archiveMarkKey,
  buildArchiveMarkSet,
  isArchiveMarked,
  isChatHiddenByArchive,
} from '@/utils/archive';
import type { Project } from '@/types';
import type { ArchiveMark } from '@/types/library';

const projects: Project[] = [
  {
    raw: {},
    id: 'proj-1',
    name: 'legacy-chats',
    worktree: '/tmp/legacy-chats',
    iconColor: null,
    updatedAt: null,
  },
];

describe('archive helpers', () => {
  test('builds folder refs and mark keys', () => {
    expect(archiveFolderRef('opencode', 'legacy-chats')).toBe('opencode::legacy-chats');
    expect(archiveMarkKey('provider', 'pi')).toBe('provider:pi');
  });

  test('matches provider, folder and project archive marks', () => {
    const providerMarks: ArchiveMark[] = [{ kind: 'provider', ref: 'opencode' }];
    expect(
      isChatHiddenByArchive({ source: 'opencode', project_name: 'x' }, providerMarks),
    ).toBe(true);
    expect(
      isChatHiddenByArchive({ source: 'pi', project_name: 'x' }, providerMarks),
    ).toBe(false);

    const folderMarks: ArchiveMark[] = [
      { kind: 'folder', ref: archiveFolderRef('opencode', 'legacy-chats') },
    ];
    expect(
      isChatHiddenByArchive(
        { source: 'opencode', project_name: 'legacy-chats' },
        folderMarks,
      ),
    ).toBe(true);
    expect(
      isChatHiddenByArchive({ source: 'opencode', project_name: 'other' }, folderMarks),
    ).toBe(false);

    const projectMarks: ArchiveMark[] = [{ kind: 'project', ref: 'proj-1' }];
    expect(
      isChatHiddenByArchive(
        { source: 'opencode', project_name: 'legacy-chats' },
        projectMarks,
        projects,
      ),
    ).toBe(true);
    expect(
      isChatHiddenByArchive(
        { source: 'opencode', project_name: 'legacy-chats' },
        projectMarks,
      ),
    ).toBe(false);
    expect(
      isChatHiddenByArchive({ source: 'opencode', project_name: 'other' }, projectMarks, projects),
    ).toBe(false);
  });

  test('mark set lookups', () => {
    const marks: ArchiveMark[] = [{ kind: 'provider', ref: 'pi' }];
    const set = buildArchiveMarkSet(marks);
    expect(isArchiveMarked(set, 'provider', 'pi')).toBe(true);
    expect(isArchiveMarked(marks, 'provider', 'pi')).toBe(true);
    expect(isArchiveMarked(marks, 'provider', 'opencode')).toBe(false);
    expect(isChatHiddenByArchive({ source: 'pi', project_name: 'x' }, [])).toBe(false);
  });
});
