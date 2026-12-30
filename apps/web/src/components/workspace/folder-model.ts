import type { Project } from '../../types';
import type { Chat, SortKey, SortRule, SourcePlatform } from '../../types/vault';
import { SOURCE_LABELS } from '../../utils/format';
import type { WorkspaceResultRow } from './types';
import { compareSortValues, getChatSizeValue } from './helpers';

export interface FolderPathSegment {
  key: string;
  name: string;
}

export interface FolderNode {
  key: string;
  level: 'provider' | 'project';
  name: string;
  source: SourcePlatform;
  projectName?: string;
  projectId?: string;
  parentId?: string | null;
  path: FolderPathSegment[];
  workspacePath?: string;
  itemCount: number;
  chatIds: string[];
  sizeBytes: number;
  latestCreated: number;
  latestUpdated: number;
  rows: WorkspaceResultRow[];
  children: FolderNode[];
}

export interface ChatFolderModel {
  providers: FolderNode[];
  byChatId: Map<string, WorkspaceResultRow>;
  subagentIds: Set<string>;
}

const PROVIDER_ORDER: SourcePlatform[] = [
  'claude_code',
  'opencode',
  'codex',
  'pi',
  'jcode',
  'antigravity',
  'claude',
  'chatgpt',
  'gemini',
];

function timestamp(value: string | undefined | null): number {
  if (!value) return 0;
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

export function collectSubagentIds(chats: Chat[]): Set<string> {
  const sessionIds = new Set<string>();
  for (const chat of chats) {
    if (chat.source_session_id) sessionIds.add(chat.source_session_id);
  }
  const result = new Set<string>();
  for (const chat of chats) {
    const parent = chat.parent_id?.trim();
    if (parent && sessionIds.has(parent)) result.add(chat.chat_id);
  }
  return result;
}

export function buildFolderModel(args: {
  results: WorkspaceResultRow[];
  allChats: Chat[];
  showSubagents: boolean;
  projects?: Project[];
  includeEmptyProjects?: boolean;
}): ChatFolderModel {
  const {
    results,
    allChats,
    showSubagents,
    projects = [],
    includeEmptyProjects = false,
  } = args;
  const subagentIds = collectSubagentIds(allChats);
  const visibleRows = results.filter(
    (row) => showSubagents || !subagentIds.has(row.chat.chat_id),
  );
  const byChatId = new Map<string, WorkspaceResultRow>();
  for (const row of visibleRows) byChatId.set(row.chat.chat_id, row);

  const projectByName = new Map<string, Project>();
  for (const project of projects) {
    if (project.name && !projectByName.has(project.name)) {
      projectByName.set(project.name, project);
    }
  }
  const parentIdOf = (project: Project): string | null =>
    project.parentId && project.parentId.trim() ? project.parentId : null;
  const sourceOf = (project: Project): string | null => {
    const provenance = (project.raw as Record<string, unknown> | undefined)?.provenance;
    if (provenance && typeof provenance === 'object') {
      const value = (provenance as Record<string, unknown>).source;
      if (typeof value === 'string' && value) return value;
    }
    return null;
  };

  const providerMap = new Map<SourcePlatform, Map<string, WorkspaceResultRow[]>>();
  for (const row of visibleRows) {
    const { chat } = row;
    let projects = providerMap.get(chat.source);
    if (!projects) {
      projects = new Map<string, WorkspaceResultRow[]>();
      providerMap.set(chat.source, projects);
    }
    const projectKey = chat.project_name.trim() || 'No project';
    const list = projects.get(projectKey) ?? [];
    list.push(row);
    projects.set(projectKey, list);
  }

  const providerSet = new Set<SourcePlatform>(providerMap.keys());
  if (includeEmptyProjects) {
    for (const project of projects) {
      if (project.adapter !== 'manual' || !project.name) continue;
      const source = sourceOf(project);
      if (source && PROVIDER_ORDER.includes(source as SourcePlatform)) {
        providerSet.add(source as SourcePlatform);
      }
    }
  }

  const providerSources = Array.from(providerSet).sort((a, b) => {
    const ai = PROVIDER_ORDER.indexOf(a);
    const bi = PROVIDER_ORDER.indexOf(b);
    if (ai !== -1 || bi !== -1) {
      if (ai === -1) return 1;
      if (bi === -1) return -1;
      return ai - bi;
    }
    return (SOURCE_LABELS[a] ?? a).localeCompare(SOURCE_LABELS[b] ?? b);
  });

  const providers: FolderNode[] = providerSources.map((source) => {
    const rowsByProject = providerMap.get(source) ?? new Map<string, WorkspaceResultRow[]>();
    type RawProjectNode = {
      name: string;
      projectId?: string;
      parentId: string | null;
      directRows: WorkspaceResultRow[];
      workspacePath?: string;
    };
    const nodes = new Map<string, RawProjectNode>();
    for (const [projectName, rows] of rowsByProject.entries()) {
      const entity = projectByName.get(projectName);
      let workspacePath: string | undefined;
      for (const row of rows) {
        if (!workspacePath && row.chat.workspace_path) workspacePath = row.chat.workspace_path;
      }
      nodes.set(projectName, {
        name: projectName,
        projectId: entity?.id,
        parentId: entity ? parentIdOf(entity) : null,
        directRows: rows,
        workspacePath,
      });
    }
    let added = true;
    while (added) {
      added = false;
      for (const project of projects) {
        if (!project.name || nodes.has(project.name)) continue;
        const parentId = parentIdOf(project);
        const matchesSource =
          includeEmptyProjects &&
          project.adapter === 'manual' &&
          sourceOf(project) === source;
        const isAncestor = Array.from(nodes.values()).some(
          (node) => node.parentId === project.id,
        );
        if (!matchesSource && !isAncestor) continue;
        nodes.set(project.name, {
          name: project.name,
          projectId: project.id,
          parentId,
          directRows: [],
          workspacePath: project.worktree || undefined,
        });
        added = true;
      }
    }

    const nodeList = Array.from(nodes.values());
    const childrenByParent = new Map<string, string[]>();
    const roots: string[] = [];
    for (const node of nodeList) {
      const parent = node.parentId
        ? nodeList.find(
            (candidate) =>
              candidate.projectId === node.parentId && candidate.name !== node.name,
          )
        : undefined;
      if (parent) {
        const list = childrenByParent.get(parent.name) ?? [];
        list.push(node.name);
        childrenByParent.set(parent.name, list);
      } else {
        roots.push(node.name);
      }
    }

    const aggregateRows = (folders: FolderNode[]): WorkspaceResultRow[] =>
      folders.flatMap((folder) => [...folder.rows, ...aggregateRows(folder.children)]);

    const buildProjectFolder = (
      name: string,
      parentKey: string | null,
      parentPath: FolderPathSegment[],
    ): FolderNode => {
      const node = nodes.get(name)!;
      const key = parentKey ? `${parentKey}/${name}` : `project:${source}:${name}`;
      const path: FolderPathSegment[] = [...parentPath, { key, name }];
      const children = (childrenByParent.get(name) ?? []).map((childName) =>
        buildProjectFolder(childName, key, path),
      );
      let sizeBytes = 0;
      let latestCreated = 0;
      let latestUpdated = 0;
      const chatIds: string[] = [];
      let workspacePath = node.workspacePath;
      const rows: WorkspaceResultRow[] = [];
      for (const row of node.directRows) {
        const { chat } = row;
        sizeBytes += getChatSizeValue(chat);
        latestCreated = Math.max(latestCreated, timestamp(chat.created_at));
        latestUpdated = Math.max(
          latestUpdated,
          timestamp(chat.updated_at ?? chat.created_at),
        );
        chatIds.push(chat.chat_id);
        rows.push(row);
        if (!workspacePath && chat.workspace_path) workspacePath = chat.workspace_path;
      }
      for (const child of children) {
        sizeBytes += child.sizeBytes;
        latestCreated = Math.max(latestCreated, child.latestCreated);
        latestUpdated = Math.max(latestUpdated, child.latestUpdated);
        chatIds.push(...child.chatIds);
        if (!workspacePath) workspacePath = child.workspacePath;
      }
      return {
        key,
        level: 'project',
        name,
        source,
        projectName: name,
        projectId: node.projectId,
        parentId: node.parentId,
        path,
        workspacePath,
        itemCount: chatIds.length,
        chatIds,
        sizeBytes,
        latestCreated,
        latestUpdated,
        rows,
        children,
      };
    };

    const projectFolders = roots.map((name) => buildProjectFolder(name, null, []));
    const childRows = aggregateRows(projectFolders);
    const chatIds = projectFolders.flatMap((folder) => folder.chatIds);
    const providerFolder: FolderNode = {
      key: `provider:${source}`,
      level: 'provider',
      name: SOURCE_LABELS[source] ?? source,
      source,
      path: [],
      itemCount: chatIds.length,
      chatIds,
      sizeBytes: projectFolders.reduce((sum, folder) => sum + folder.sizeBytes, 0),
      latestCreated: projectFolders.reduce((max, folder) => Math.max(max, folder.latestCreated), 0),
      latestUpdated: projectFolders.reduce((max, folder) => Math.max(max, folder.latestUpdated), 0),
      rows: childRows,
      children: projectFolders,
    };
    return providerFolder;
  });

  return { providers, byChatId, subagentIds };
}

export function folderSortValue(folder: FolderNode, key: SortKey): number | string {
  switch (key) {
    case 'created_at':
      return folder.latestCreated;
    case 'updated_at':
      return folder.latestUpdated;
    case 'title':
    case 'project':
      return folder.name;
    case 'source':
      return SOURCE_LABELS[folder.source] ?? folder.source;
    case 'size':
      return folder.sizeBytes;
    case 'messages':
      return folder.itemCount;
    default:
      return 0;
  }
}

export function compareFoldersByRules(a: FolderNode, b: FolderNode, rules: SortRule[]): number {
  for (const rule of rules) {
    const delta = compareSortValues(
      folderSortValue(a, rule.key),
      folderSortValue(b, rule.key),
    );
    if (delta !== 0) return rule.direction === 'asc' ? delta : -delta;
  }
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
}

export function compareFolderWithChat(
  folder: FolderNode,
  chat: Chat,
  rules: SortRule[],
): number {
  for (const rule of rules) {
    const folderValue = folderSortValue(folder, rule.key);
    const chatValue =
      rule.key === 'title'
        ? chat.title
        : rule.key === 'project'
          ? chat.project_name
        : rule.key === 'source'
          ? SOURCE_LABELS[chat.source] ?? chat.source
          : rule.key === 'size'
            ? getChatSizeValue(chat)
            : rule.key === 'messages'
              ? chat.messages.length
              : rule.key === 'updated_at'
                ? timestamp(chat.updated_at ?? chat.created_at)
                : timestamp(chat.created_at);
    const delta = compareSortValues(folderValue, chatValue);
    if (delta !== 0) return rule.direction === 'asc' ? delta : -delta;
  }
  return 0;
}
