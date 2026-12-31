# Local Ingest API

The local ingest API lets an external script add chats from any provider to the
ArchiveChat library without shipping a new binary adapter. You pull data from
your provider, convert it to the canonical record format, and push batches over
HTTP to the local server.

The API is versioned (`schemaVersion: 1`) and local-only. It is intended for a
script running on the same machine as ArchiveChat.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/library/ingest` | Push one batch of canonical records. |
| `GET` | `/api/library/ingest/schema` | Return the JSON Schema in `docs/ingest.schema.json`. |

Example:

```bash
curl -sS -X POST http://localhost:3456/api/library/ingest \
  -H 'Content-Type: application/x-ndjson' \
  -H 'X-Ingest-Batch-Id: provider-1-0001' \
  --data-binary @batch.ndjson
```

## Accepted content types and body shapes

| `Content-Type` | Body |
| --- | --- |
| `application/x-ndjson` (also `application/ndjson`, `application/jsonl`, `application/x-jsonl`) | One JSON record per line. Blank lines are ignored. |
| `text/plain` | Same line-oriented NDJSON handling. |
| `application/json` | One JSON document: an `ExportDocument`, an array of records, a `{"records":[...]}` envelope, or a `{"sessions":[...]}` envelope. |

Each request is processed atomically. The full body is read and validated
before anything is committed, and valid sessions for the request are imported
through the library's existing `importDecodedPack` transaction. If the client
connection drops mid-body, no records from that request are committed.

## NDJSON record types

NDJSON records are validated strictly. A record must be a JSON object with a
`type` field set to one of `manifest`, `project`, `session`, `event`, or
`message`. A single-line `ExportDocument` (with `schemaVersion`, `session`, and
`messages`) is also accepted inside NDJSON.

### `manifest` (optional)

| Field | Type | Notes |
| --- | --- | --- |
| `type` | `"manifest"` | Required. |
| `schemaVersion` | `1` | Required by the schema when present; any value other than `1` is rejected. |
| `vendor` | string | Optional provider label for import metadata. |
| `exportedAt` | string | Optional ISO timestamp. |
| `batchId` | string | Optional batch id when `X-Ingest-Batch-Id` and the query parameter are not set. |

### `project`

Matched to `CanonicalProject` in `apps/server/src/core/types.ts`.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `type` | `"project"` | yes | |
| `id` | non-empty string | yes | Vendor project id. Sessions reference this in `projectId`. |
| `name` | string | yes | Project display name. |
| `worktree` | string | yes | Filesystem path, may be empty. |
| `iconColor` | string or null | no | |
| `createdAt`, `updatedAt` | ISO string or null | no | |
| `logicalId` | non-empty string | no | Stable global id. Defaults to `project.id` in the library. |
| `vendorMeta`, `provenance` | object | no | |

### `session`

Matched to `CanonicalSession`. A session line can optionally include inline
`messages` and `events` arrays for a compact single-line chat. Otherwise send
separate `message` and `event` lines that reference the session id.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `type` | `"session"` | yes | |
| `id` | non-empty string | yes | Vendor session id, unique within the batch. |
| `vendor` | non-empty string | yes | Provider name, for example `my-provider`. |
| `projectId` | string or null | no | Defaults to null. Matched to a `project` line in the same batch. |
| `parentId` | string or null | no | Parent vendor session id for subagents. |
| `parentCallId`, `relation` | string or null | no | |
| `title`, `summary`, `directory`, `status` | string or null | no | |
| `createdAt`, `updatedAt` | ISO string or null | no | |
| `sourcePath` | string | no | |
| `logicalId` | non-empty string | no | Stable global id. Defaults to `${vendor}:${id}`. |
| `lifecycle` | `imported`, `hidden`, `trashed`, `purged` | no | Defaults to `imported`. |
| `hidden`, `trashed`, `starred`, `pinned` | boolean | no | |
| `tags` | string array | no | |
| `vendorMeta`, `provenance` | object | no | |
| `messages` | canonical message array | no | Inline convenience, sessionId defaults to this session. |
| `events` | canonical event array | no | Inline convenience, sessionId defaults to this session. |

### `message`

Matched to `CanonicalMessage` and `CanonicalPart`.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `type` | `"message"` | yes | |
| `id` | non-empty string | yes | Unique within the session. |
| `sessionId` | non-empty string | yes (unless inline on a session) | Must reference a session in the same batch. |
| `ordinal` | finite number | yes | Sort order within the session. |
| `kind` | non-empty string | no | Defaults to `message`. |
| `role` | string or null | no | For example `user` or `assistant`. |
| `parentId` | string or null | no | |
| `modelId`, `providerId`, `agent` | string or null | no | |
| `usage` | object or null | no | |
| `createdAt`, `updatedAt` | ISO string or null | no | |
| `parts` | canonical part array | yes | Each part needs a non-empty `type`. Text and reasoning parts need `text`; tool parts need `name`. |
| `vendorMeta` | object | no | |

### `event`

Matched to `CanonicalEvent`.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `type` | `"event"` | yes | |
| `id` | non-empty string | yes | |
| `sessionId` | non-empty string | yes (unless inline on a session) | Must reference a session in the same batch. |
| `ordinal` | finite number | yes | |
| `kind` | non-empty string | yes | |
| `data` | object | yes | |
| `createdAt` | ISO string or null | no | |
| `vendorMeta` | object | no | |

### `ExportDocument`

The JSON document produced by the existing ArchiveChat export format is
accepted directly as `application/json` (or as a single NDJSON line). Ingest
converts its `Session`, `Message`, `SessionEvent`, `Project`, and `SubagentExport`
fields into canonical records. Numeric epoch timestamps are converted to ISO
strings. `attachments[].dataUri` values are decoded into library assets and
linked to matching message parts.

## JSON envelopes

`application/json` accepts these shapes in addition to `ExportDocument`:

```json
{
  "batchId": "provider-1-0002",
  "sessions": [
    {
      "project": { "id": "p1", "name": "Demo", "worktree": "/tmp/demo" },
      "session": { "type": "session", "id": "s1", "vendor": "my-provider" },
      "messages": [
        {
          "type": "message",
          "id": "m1",
          "sessionId": "s1",
          "ordinal": 0,
          "role": "user",
          "parts": [{ "type": "text", "text": "Hi" }]
        }
      ]
    }
  ]
}
```

Other accepted forms are an array of records, `{"records":[...]}`, or a single
record object.

## Example batch

```jsonl
{"type":"manifest","schemaVersion":1,"vendor":"my-provider","batchId":"provider-1-0001"}
{"type":"project","id":"proj-1","name":"My Project","worktree":"/home/me/project","createdAt":"2026-01-01T00:00:00.000Z","updatedAt":"2026-01-01T00:00:00.000Z","logicalId":"my-provider:proj-1"}
{"type":"session","id":"sess-1","projectId":"proj-1","parentId":null,"title":"First chat","createdAt":"2026-01-01T00:00:00.000Z","updatedAt":"2026-01-01T00:01:00.000Z","vendor":"my-provider","logicalId":"my-provider:sess-1"}
{"type":"message","id":"msg-1","sessionId":"sess-1","ordinal":0,"role":"user","kind":"message","createdAt":"2026-01-01T00:00:01.000Z","updatedAt":"2026-01-01T00:00:01.000Z","parts":[{"type":"text","id":"part-1","text":"Hello from my provider"}]}
{"type":"message","id":"msg-2","sessionId":"sess-1","ordinal":1,"role":"assistant","kind":"message","createdAt":"2026-01-01T00:00:02.000Z","updatedAt":"2026-01-01T00:00:02.000Z","parts":[{"type":"text","id":"part-2","text":"Hello back"}]}
```

## Response shape

Success responses use HTTP 200, including partial success:

```json
{
  "ok": true,
  "partial": false,
  "batchId": "provider-1-0001",
  "imported": 1,
  "skipped": 0,
  "failed": 0,
  "errors": [],
  "sessions": [
    {
      "line": 3,
      "vendorSessionId": "sess-1",
      "logicalId": "my-provider:sess-1",
      "id": "pack_...:ses:sess-1",
      "status": "imported",
      "messageCount": 2,
      "eventCount": 0
    }
  ],
  "sessionIds": ["pack_...:ses:sess-1"],
  "logicalIds": ["my-provider:sess-1"],
  "packId": "pack_..."
}
```

| Field | Meaning |
| --- | --- |
| `ok` | `true` when `failed` is 0. Partial success still returns HTTP 200 with `ok: false` and `partial: true`. |
| `partial` | `true` when some records imported/skipped and some lines failed. |
| `imported` | Number of new sessions imported into the library. |
| `skipped` | Number of sessions skipped because their logical id already exists or the content hash was already imported. |
| `failed` | Number of line/record errors. |
| `errors` | Array of `{ "line": number, "message": string, "code"?: string }`. A malformed NDJSON line reports its physical line number. |
| `sessions` | Per-session outcome with vendor session id, library id, logical id, and counts. |
| `sessionIds`, `logicalIds` | Convenience arrays of imported library ids and accepted logical ids. |
| `packId` | Library pack created for the imported batch, or the existing pack on content-hash dedupe. |
| `replayed` | Added only when a batch id replays a cached response. |

HTTP errors use `{ "ok": false, "error": "...", "code": "..." }` with these
statuses:

| Status | When |
| --- | --- |
| `400` | Malformed JSON document, empty body, invalid UTF-8, invalid batch id, invalid JSON document shape, or interrupted body. |
| `413` | Request exceeds 8 MiB, a single NDJSON line exceeds 1 MiB, or a batch exceeds 5000 records. |
| `415` | Unsupported `Content-Type`. |
| `409` | A batch id was reused with a different request body. |
| `403` | Library is not available. |

## Idempotency, dedupe, and batch replay

Two layers prevent duplicates:

1. Logical id dedupe: before importing, each session's `logicalId` (default
   `${vendor}:${id}`) is checked against existing library sessions. Already
   present sessions are counted in `skipped` and are not re-imported.
2. Content hash dedupe: the valid bundle is hashed and imported through the
   existing `importDecodedPack` path, which stores the hash on the pack. An
   identical bundle is reported as deduplicated and skipped.

Batch id idempotency:

- Send `X-Ingest-Batch-Id: <id>` (also accepted as `?batchId=<id>`, a top-level
  `batchId` in a JSON document, or `batchId` in a `manifest` line).
- The first completed response for that id is cached in server memory (up to
  256 recent batches). Re-sending the same body with the same id returns the
  cached result with `replayed: true` and header `X-Ingest-Batch-Replayed: true`.
- Reusing the same id with a different body returns `409 batch_conflict`.
- The cache is process-local. After a server restart, logical id and content
  hash dedupe still prevent duplicates, so replaying the same batch is safe.

## Limits

| Limit | Value |
| --- | --- |
| Maximum request body | 8 MiB (`8_388_608` bytes) |
| Maximum records per request | 5000 |
| Maximum NDJSON line length | 1 MiB |
| Batch replay cache | 256 entries, process-local |

Keep batches comfortably below these limits, for example 50 to 500 messages or
1 to 2 MiB per request.

## Script workflow

A provider script normally does the following:

1. Connect to the provider API, often an HTTP/2 streamed endpoint.
2. Parse streamed messages and convert each item into canonical records. Keep a
   stable vendor session id and derive `logicalId` from it.
3. Accumulate a batch of records bounded by count and byte size.
4. Create one `manifest` line with a unique `batchId` and send the batch to
   `POST /api/library/ingest` with `Content-Type: application/x-ndjson` and
   `X-Ingest-Batch-Id`.
5. On success, record the batch id as acknowledged and continue with the next
   batch.
6. On failure, retry the same batch id with exponential backoff. Because the
   batch is atomic, a retry either imports the whole batch once or replays the
   cached result.

`examples/ingest-provider.ts` is a runnable Bun reference script that does an
HTTP/2 streaming GET with `node:http2`, converts sample provider records to
canonical NDJSON, and pushes batches with reconnect, retry, backoff, and resume
from the last acknowledged batch.

## Failure, retry, and resume table

| Failure | What the server did | Client action |
| --- | --- | --- |
| Stream reset or connection dropped mid-body | Read stopped before import. Nothing was committed. | Reconnect to provider or retry the same batch with the same batch id. |
| Partial line at end of stream | Malformed NDJSON line is reported in `errors` with a line number. Other valid records still import in that request. | Fix the producer so complete lines are sent, or resend only the failed record in the next batch. |
| Request timeout / network timeout | If the server finished, the batch may be imported and cached. If not, nothing was committed. | Retry the same batch id. Replay or idempotent dedupe makes it safe. |
| HTTP `429` or `5xx` | Batch not acknowledged. Server may or may not have committed before a proxy error. | Back off exponentially and retry the same batch id. |
| HTTP `400` malformed JSON document or `413` limit | Request rejected before import. Nothing committed. | Fix the payload or split into smaller batches. Do not retry unchanged. |
| Duplicate batch (same id, same body) | Returns cached result with `replayed: true`. | Treat as success and advance the acknowledged cursor. |
| Duplicate batch id with different body | Returns `409 batch_conflict`. | Use a new unique batch id for changed content. |
| Duplicate content without batch id | Logical id or content hash dedupe skips sessions. | Continue. Counts show `skipped`. |
| Provider stream disconnect before finishing | Local batches already acknowledged remain imported. | Reconnect and resume from the provider cursor or skip already acknowledged batches. |

Resume strategy for streamed providers: maintain the last acknowledged batch
index (or provider cursor) locally. After a reconnect, start from that cursor
if the provider supports it, or discard records until the next batch boundary.
Re-sending the last unacknowledged batch with the same batch id is always safe.

## Security note

The ingest API is local-only and has no authentication so scripts on the same
machine can use it directly. Treat the server port as trusted local input, do
not expose it to untrusted networks, and validate provider data before pushing.
A future version may add an optional local bearer token (`Authorization:
Bearer <token>`) without changing the record format. Ingested records are
treated as untrusted text, are stored in the local library database, and do not
execute anything. Keep batches free of secrets you do not want stored in the
library.

## Using the canonical JSON Schema

The schema lives at `docs/ingest.schema.json` and is also served at
`GET /api/library/ingest/schema`. It describes every NDJSON record type,
`ExportDocument`, and the `application/json` envelopes, and references the
canonical fields from `apps/server/src/core/types.ts`.

Fetch it directly:

```bash
curl -s http://localhost:3456/api/library/ingest/schema > ingest.schema.json
```

Validate a document or record against it with any JSON Schema 2020-12
validator, for example Ajv in TypeScript:

```ts
import Ajv2020 from "ajv/dist/2020";
import schema from "../docs/ingest.schema.json";

const validate = new Ajv2020({ strict: false }).compile(schema);
const ok = validate(record);
if (!ok) console.error(validate.errors);
```

For NDJSON, validate each parsed line against the `#/$defs/ingestRecord`
definition. For a full `application/json` body, validate against the root schema.
