import { Type, type Static, type TSchema } from "typebox";
import Value from "typebox/value";

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

export function validateWithSchema<const Schema extends TSchema>(
  schema: Schema,
  input: unknown,
): ValidationResult<Static<Schema>> {
  if (Value.Check(schema, input)) {
    return { ok: true, value: input as Static<Schema> };
  }
  const issue = Value.Errors(schema, input)[0];
  const path =
    issue?.instancePath && issue.instancePath !== "/" ? `${issue.instancePath}: ` : "";
  return { ok: false, error: issue ? `${path}${issue.message}` : "Invalid value" };
}

export const chatsSearchSchema = Type.Object({
  message: Type.Optional(Type.String({ minLength: 1 })),
  tab: Type.Optional(Type.String({ minLength: 1 })),
});
export type ChatsSearch = Static<typeof chatsSearchSchema>;

export const settingsTabValues = ["general", "shortcuts", "storage", "export"] as const;
export const settingsTabSchema = Type.Union([
  Type.Literal("general"),
  Type.Literal("shortcuts"),
  Type.Literal("storage"),
  Type.Literal("export"),
]);
export const workspaceSidebarTabValues = ["sources", "tags", "lists"] as const;
export const workspaceSidebarTabSchema = Type.Union([
  Type.Literal("sources"),
  Type.Literal("tags"),
  Type.Literal("lists"),
]);
export const settingsSearchSchema = Type.Object({
  tab: Type.Optional(settingsTabSchema),
  sidebarTab: Type.Optional(workspaceSidebarTabSchema),
});
export type SettingsSearch = Static<typeof settingsSearchSchema>;

export const workspaceSearchSchema = Type.Object({
  tab: Type.Optional(Type.String({ minLength: 1 })),
  q: Type.Optional(Type.String()),
  filters: Type.Optional(Type.String()),
  match: Type.Optional(
    Type.Union([Type.Literal("all"), Type.Literal("any")]),
  ),
  scope: Type.Optional(
    Type.Union([Type.Literal("title"), Type.Literal("all")]),
  ),
  role: Type.Optional(
    Type.Union([
      Type.Literal("all"),
      Type.Literal("user"),
      Type.Literal("assistant"),
      Type.Literal("tools"),
    ]),
  ),
});
export type WorkspaceSearch = Static<typeof workspaceSearchSchema>;

export const workspaceChatSearchSchema = Type.Object({
  message: Type.Optional(Type.String({ minLength: 1 })),
});
export type WorkspaceChatSearch = Static<typeof workspaceChatSearchSchema>;

export const importTabValues = ["import", "jobs"] as const;
export const importTabSchema = Type.Union([
  Type.Literal("import"),
  Type.Literal("jobs"),
]);
export const importSearchSchema = Type.Object({
  tab: Type.Optional(importTabSchema),
});
export type ImportSearch = Static<typeof importSearchSchema>;

export const listNameSchema = Type.String({ minLength: 1, pattern: /\S/ });
export const createListNameSchema = listNameSchema;
export const createListSchema = Type.Object({
  name: listNameSchema,
});
export type CreateListInput = Static<typeof createListSchema>;

export function validateListName(value: unknown): ValidationResult<string> {
  const candidate = typeof value === "string" ? value.trim() : value;
  return validateWithSchema(listNameSchema, candidate);
}
