import type { Project, Session } from "./types";

export type SessionIndexEntry = {
  id: string;
  projectId: string;
  parentId: string | null;
  title: string | null;
  summary: string | null;
  directory: string | null;
  createdAt: number | null;
  updatedAt: number | null;
  sourcePath: string;
  vendorMeta?: Record<string, unknown>;
};

export interface SessionIndex<Entry extends SessionIndexEntry = SessionIndexEntry> {
  refresh?(): Promise<void> | void;
  listProjects(): Promise<Project[]> | Project[];
  listSessions(projectId: string): Promise<Session[]> | Session[];
  getEntry(sessionId: string): Promise<Entry | null> | Entry | null;
  entries?(): Promise<Entry[]> | Entry[];
}
