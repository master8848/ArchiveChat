import type { JsonObject, Message, Part, Project, Session } from "./types";

export function projectToApi(project: Project): JsonObject {
  const raw = project.raw ?? {};
  const result: JsonObject = {
    ...raw,
    id: project.id,
    worktree: project.worktree,
    name: raw.name !== undefined ? raw.name : project.name,
    parent_id: raw.parent_id !== undefined ? raw.parent_id : (project.parentId ?? null),
    parentId: raw.parentId !== undefined ? raw.parentId : (project.parentId ?? null),
    adapter: raw.adapter !== undefined ? raw.adapter : (project.adapter ?? null),
    sourceId: raw.sourceId !== undefined ? raw.sourceId : (project.sourceId ?? null),
    icon_color: raw.icon_color !== undefined ? raw.icon_color : project.iconColor,
    iconColor: project.iconColor,
    time_created: project.createdAt,
    time_updated: project.updatedAt,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  };
  if (project.logicalId) result.logicalId = project.logicalId;
  if (project.provenance) result.provenance = project.provenance;
  if (project.sessionCount !== undefined) result.sessionCount = project.sessionCount;
  if (project.byteSize !== undefined) result.byteSize = project.byteSize;
  return result;
}

export function sessionToApi(session: Session): JsonObject {
  const raw = session.raw ?? {};
  const result: JsonObject = {
    ...raw,
    id: session.id,
    project_id: session.projectId,
    projectId: session.projectId,
    parent_id: session.parentId,
    parentId: session.parentId,
    title: session.title,
    summary: session.summary,
    directory: session.directory,
    time_created: session.createdAt,
    time_updated: session.updatedAt,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
  };
  if (session.projectName !== undefined) {
    result.project_name = session.projectName;
    result.projectName = session.projectName;
  }
  if (session.projectWorktree !== undefined) {
    result.project_worktree = session.projectWorktree;
    result.projectWorktree = session.projectWorktree;
  }
  if (session.sourcePath !== undefined) {
    result.sourcePath = session.sourcePath;
    result.source_path = session.sourcePath;
  }
  if (session.vendorMeta !== undefined) result.vendorMeta = session.vendorMeta;
  if (session.logicalId !== undefined) result.logicalId = session.logicalId;
  if (session.lifecycle !== undefined) result.lifecycle = session.lifecycle;
  if (session.hidden !== undefined) result.hidden = session.hidden;
  if (session.trashed !== undefined) result.trashed = session.trashed;
  if (session.starred !== undefined) result.starred = session.starred;
  if (session.pinned !== undefined) result.pinned = session.pinned;
  if (session.tags !== undefined) result.tags = session.tags;
  if (session.provenance !== undefined) result.provenance = session.provenance;
  if (session.importId !== undefined) {
    result.importId = session.importId;
    result.import_id = session.importId;
  }
  if (session.byteSize !== undefined) result.byteSize = session.byteSize;
  if (session.branches !== undefined) {
    result.branches = session.branches.map((branch) => ({
      id: branch.id,
      leafId: branch.leafId,
      createdAt: branch.createdAt,
      eventCount: branch.eventCount,
      messages: branch.messages.map(messageToApi),
    }));
  }
  return result;
}

export function partToApi(part: Part): JsonObject {
  const record = { ...(part as JsonObject) };
  const type = String(record.type ?? "text");
  const result: JsonObject = {
    ...(part.raw ?? {}),
    ...record,
    id: part.id,
    type,
    time_created: part.createdAt ?? part.time_created ?? null,
    createdAt: part.createdAt ?? null,
    updatedAt: part.updatedAt ?? null,
  };

  if (type === "tool") {
    const name = record.name ?? record.tool ?? "unknown";
    const existingState =
      record.state && typeof record.state === "object" && !Array.isArray(record.state)
        ? (record.state as JsonObject)
        : {};
    const state: JsonObject = {
      ...existingState,
      status: record.status ?? existingState.status ?? null,
      input: record.input ?? existingState.input ?? {},
      output: record.output ?? existingState.output,
      content: record.content ?? existingState.content,
    };
    result.name = name;
    result.tool = record.tool ?? name;
    result.callId = record.callId ?? record.callID ?? record.id;
    result.callID = record.callID ?? record.callId;
    result.state = state;
  } else if (type === "file" || type === "attachment") {
    if (result.mime === undefined && result.mimeType !== undefined) result.mime = result.mimeType;
    if (result.mimeType === undefined && result.mime !== undefined) result.mimeType = result.mime;
  } else if (type === "text" || type === "reasoning") {
    if (typeof result.text !== "string")
      result.text = result.text === undefined ? "" : String(result.text);
  }
  return result;
}

export function messageToApi(message: Message): JsonObject {
  const base: JsonObject = {
    ...(message.raw ?? {}),
    id: message.id,
    sessionId: message.sessionId,
    session_id: message.sessionId,
    parentId: message.parentId ?? null,
    parent_id: message.parentId ?? null,
    ordinal: message.ordinal,
    time_created: message.createdAt,
    time_updated: message.updatedAt,
    createdAt: message.createdAt,
    updatedAt: message.updatedAt,
    timestamp: message.createdAt ?? message.updatedAt,
    role: message.role,
    kind: message.kind,
    modelID: message.modelId ?? null,
    modelId: message.modelId ?? null,
    model: message.modelId ?? null,
    providerID: message.providerId ?? null,
    providerId: message.providerId ?? null,
    agent: message.agent ?? null,
    cost: message.cost ?? null,
    tokens: message.tokens ?? null,
    parts: message.parts.map(partToApi),
  };
  if (message.vendorMeta !== undefined) base.vendorMeta = message.vendorMeta;
  if (message.kind === "subagent") {
    base._type = "subagent";
    base.title = message.title ?? null;
    base.summary = message.summary ?? null;
    base.directory = message.directory ?? null;
    base.role = null;
    base.modelID = null;
    base.model = null;
    base.providerID = null;
    base.agent = null;
    base.cost = null;
    base.tokens = null;
    base.parts = [];
  }
  return base;
}

export function subagentRefMessage(
  parentSessionId: string,
  subagent: Session,
  ordinal: number,
): Message {
  return {
    id: subagent.id,
    sessionId: parentSessionId,
    parentId: null,
    ordinal,
    createdAt: subagent.createdAt,
    updatedAt: subagent.updatedAt,
    role: null,
    kind: "subagent",
    title: subagent.title,
    summary: subagent.summary,
    directory: subagent.directory,
    parts: [],
  };
}

export function withSubagentRefs(
  parentSessionId: string,
  messages: Message[],
  subagents: Session[],
): Message[] {
  const combined = [...messages];
  let index = combined.length;
  for (const subagent of subagents) {
    combined.push(subagentRefMessage(parentSessionId, subagent, index++));
  }
  combined.sort((a, b) => {
    const taValue = Number(a.createdAt);
    const tbValue = Number(b.createdAt);
    const ta = Number.isFinite(taValue) ? taValue : 0;
    const tb = Number.isFinite(tbValue) ? tbValue : 0;
    return ta - tb;
  });
  return combined;
}
