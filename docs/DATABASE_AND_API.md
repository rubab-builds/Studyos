# Database Schema & API Reference

StudyOS persists all structured data in SQLite (`data/studyos.db` via Node 22 `node:sqlite` in WAL mode with foreign keys enabled) and stores original uploaded files in `data/documents/`.

---

## SQLite Tables

Migrations run automatically on server boot (`server/db.ts`).

| Table | Purpose | Key Columns & Relationships |
| :--- | :--- | :--- |
| `schema_migrations` | Tracks applied schema versions | `version` (PK), `applied_at` |
| `folders` | Default & custom subject folders | `id` (PK), `name` (UNIQUE), `is_default` |
| `workspaces` | Personal course / exam / topic spaces | `id` (PK), `title`, `description`, `subject` |
| `documents` | Uploaded file metadata & indexing state | `id` (PK), `stored_filename`, `sha256` (duplicate detection), `folder_id` → `folders`, `workspace_id` → `workspaces`, `status`, `progress`, `embedding_mode` |
| `document_chunks` | Page/heading-tagged extracted text segments | `id` (PK), `document_id` → `documents` (CASCADE), `chunk_index`, `page_number`, `section_heading`, `content` |
| `embeddings` | Persisted vector embeddings per chunk | `chunk_id` (PK) → `document_chunks` (CASCADE), `document_id`, `provider_id`, `model_id`, `dimensions`, `vector_json` |
| `conversations` | AI chat sessions & mode settings | `id` (PK), `workspace_id` → `workspaces`, `study_mode`, `knowledge_source`, `difficulty`, `provider_id`, `model_id`, `document_ids_json` |
| `messages` | Chat messages, citations & engine metadata | `id` (PK), `conversation_id` → `conversations` (CASCADE), `role`, `content`, `citations_json`, `attachments_json`, `metadata_json` |
| `notes` | Markdown/KaTeX study notes | `id` (PK), `title`, `content`, `subject`, `workspace_id`, `source_document_id`, `source_page`, `source_conversation_id` |
| `flashcards` | Active-recall cards & review state | `id` (PK), `front`, `back`, `deck_name`, `workspace_id`, `source_document_id`, `status` (`new`/`review`/`understood`), `review_count` |
| `quizzes` | Generated MCQ practice exams | `id` (PK), `title`, `subject`, `workspace_id`, `source_document_id`, `questions_json` |
| `quiz_attempts` | Graded quiz submissions | `id` (PK), `quiz_id` → `quizzes` (CASCADE), `answers_json`, `score`, `total` |
| `bookmarks` | Quick links inside workspaces | `id` (PK), `workspace_id`, `target_type`, `target_id`, `label` |
| `ai_providers` | Provider metadata & encrypted credentials | `id` (PK), `kind`, `is_local`, `enabled`, `base_url`, `encrypted_api_key`, `selected_model`, `last_status` |
| `ai_models` | Discovered & built-in models per provider | `(provider_id, id)` (PK), `display_name`, `capabilities_json` |
| `history_events` | Searchable study activity log | `id` (PK), `event_type`, `title`, `subtitle`, `target_type`, `target_id` |
| `application_settings` | Key/value JSON preferences | `key` (PK), `value_json` |
| `upload_sessions` | Tracks resumable chunked uploads | `id` (PK), `total_size`, `total_chunks`, `received_chunks_json` |

---

## REST & SSE API Endpoints

When `STUDYOS_ACCESS_TOKEN` is set, include `Authorization: Bearer <token>` on all `/api/*` requests except `/api/health` and `/api/access/status`.

### System & Health
- `GET /api/health` — service health check (`{ ok: true, service: "studyos" }`).
- `GET /api/access/status` — reports whether a remote access token is required.

### Documents & Folders (`/api/documents`)
- `GET /api/documents/folders` — list subject folders with document counts.
- `POST /api/documents/folders` — create a custom folder (`{ name }`).
- `DELETE /api/documents/folders/:id` — delete a custom folder (re-assigns its docs to General Knowledge).
- `GET /api/documents` — list/filter documents (`?q=`, `?subject=`, `?workspaceId=`, `?status=`).
- `POST /api/documents/upload` — multipart upload (up to 10 files) with duplicate detection.
- `POST /api/documents/upload-init` — start a resumable chunked upload session.
- `POST /api/documents/upload-chunk` — upload one binary chunk (`sessionId`, `chunkIndex`, `chunk`).
- `POST /api/documents/upload-complete` — assemble chunks, verify SHA-256, and enqueue indexing.
- `GET /api/documents/:id` — fetch document metadata and up to 200 extracted chunks (logs `document_opened`).
- `GET /api/documents/:id/file` — securely stream the original file inline with `nosniff`.
- `PATCH /api/documents/:id` — rename or update `subject`, `workspaceId`, and `tags`.
- `POST /api/documents/:id/reindex` — re-run extraction, chunking, and embedding generation.
- `DELETE /api/documents/:id` — remove DB record, chunks, embeddings, and stored file.

### Conversations & Streaming Chat (`/api/chat`)
- `GET /api/chat/conversations` — search/list conversations (`?q=`, `?workspaceId=`).
- `POST /api/chat/conversations` — create a new conversation session.
- `GET /api/chat/conversations/:id` — load conversation settings and full message list.
- `PATCH /api/chat/conversations/:id` — update title, mode, knowledge source, model, or scoped docs.
- `DELETE /api/chat/conversations/:id` — delete a conversation and its messages.
- `POST /api/chat/stream` — Server-Sent Events (SSE) endpoint emitting:
  - `event: meta` — matched citations, retrieval mode (`semantic` / `hybrid` / `lexical`), and active provider/model.
  - `event: delta` — incremental text chunks.
  - `event: done` — final message ID, citations, and metadata.
  - `event: error` — descriptive error without silently switching providers.

### Study Data (`/api/study`)
- `GET /api/study/overview` — counts and recent items for Home.
- `GET / POST / PATCH / DELETE /api/study/workspaces` — manage workspaces and counts.
- `GET / POST / DELETE /api/study/bookmarks` — manage bookmarks.
- `GET / POST / PATCH / DELETE /api/study/notes` — manage Markdown/KaTeX notes.
- `GET / POST / PATCH / DELETE /api/study/flashcards` — manage cards and review status.
- `POST /api/study/flashcards/generate` — AI-generate JSON flashcards from a topic, document, or note.
- `GET / DELETE /api/study/quizzes` — list/delete quizzes.
- `POST /api/study/quizzes/generate` — AI-generate MCQ practice exam from a topic or document.
- `POST /api/study/quizzes/:id/attempt` — submit answers and record graded score.
- `GET / DELETE /api/study/history` — search, filter, delete individual entries, or clear history.

### Settings, Providers & Backups (`/api/settings`)
- `GET / PATCH /api/settings` — read or update theme, font size, default model, task routing, and processing config.
- `GET /api/settings/providers` — public provider list (never exposes plaintext API keys).
- `PATCH /api/settings/providers/:id` — update base URL, model, enabled state, or encrypted API key (`apiKey` / `removeApiKey`).
- `POST /api/settings/providers/:id/test` — verify connectivity and refresh discovered models.
- `GET /api/settings/storage` — SQLite size, document folder size, chunk count, and embedding count.
- `POST /api/settings/reindex-all` — enqueue all documents for re-indexing.
- `GET /api/settings/backup/export` — download ZIP archive (excludes API keys).
- `POST /api/settings/backup/restore` — restore database tables and document files from ZIP.
- `DELETE /api/settings/data/all?confirm=DELETE_ALL_DATA` — wipe all personal study records and files.
