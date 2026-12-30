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

export const settingsTabValues = ["general", "storage", "export"] as const;
export const settingsTabSchema = Type.Union([
  Type.Literal("general"),
  Type.Literal("storage"),
  Type.Literal("export"),
]);
export const settingsSearchSchema = Type.Object({
  tab: Type.Optional(settingsTabSchema),
});
export type SettingsSearch = Static<typeof settingsSearchSchema>;

export const importTabValues = ["import", "jobs"] as const;
export const importTabSchema = Type.Union([
  Type.Literal("import"),
  Type.Literal("jobs"),
]);
export const importSearchSchema = Type.Object({
  tab: Type.Optional(importTabSchema),
});
export type ImportSearch = Static<typeof importSearchSchema>;

export const retentionDaysSchema = Type.Number({ exclusiveMinimum: 0 });
export type RetentionDays = Static<typeof retentionDaysSchema>;

export function validateRetentionDays(value: unknown): ValidationResult<RetentionDays> {
  let candidate = value;
  if (typeof candidate === "string") {
    const trimmed = candidate.trim();
    candidate = trimmed === "" ? undefined : Number(trimmed);
  }
  return validateWithSchema(retentionDaysSchema, candidate);
}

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
