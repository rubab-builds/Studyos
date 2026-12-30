# StudyOS — Personal AI Study Workspace

A single-owner, login-free academic study workspace designed primarily for **Android Chrome** smartphones while remaining fully responsive on tablets and desktop browsers.

StudyOS combines a document library, hybrid RAG (vector + keyword) retrieval, multi-provider AI chat, local LLM (Ollama) support, Markdown/KaTeX notes, active-recall flashcards, practice quizzes, and organized subject workspaces in one self-contained web application.

---

## Key Highlights

- **Opens directly without login** — built for a single personal owner, with optional bearer-token protection (`STUDYOS_ACCESS_TOKEN`) if you deploy remotely.
- **Mobile-first Android Chrome UX** — thumb-zone bottom navigation bar, safe-area inset padding, touch-friendly controls, horizontally scrollable math equations and code blocks, and Light / Dark / System themes.
- **Large document ingestion** — supports **PDF, DOCX, PPTX, TXT, Markdown, CSV, JPG, JPEG, PNG, and WEBP** with resumable chunked uploads (`> 6 MB`), SHA-256 duplicate detection, background processing queue, and page/slide source tracking.
- **Hybrid RAG with citations** — generates semantic embeddings (e.g., `gemini-embedding-2`) stored in SQLite and combines cosine similarity with lexical matching so retrieval keeps working even without an embedding API key.
- **Multi-provider + Local LLM** — plug in **Google Gemini**, **OpenAI**, **Anthropic**, **OpenRouter**, **Custom OpenAI-compatible endpoints**, **Ollama**, or **Local OpenAI-compatible servers** with encrypted server-side credential storage.
- **Strict local privacy boundary** — when a local provider is selected, prompts route **Android Chrome → StudyOS Backend → Local LLM Server** and never silently fall back to cloud APIs.
- **Portable backups** — export and restore your documents, chunks, notes, chats, workspaces, flashcards, quizzes, bookmarks, and settings as a single `.zip` archive (API credentials are intentionally excluded).

---

## Architecture

This build runs as a unified **TypeScript** full-stack application on **Node.js 22 + Express + React 19 + Vite + Tailwind CSS v4** (using Node's built-in persistent SQLite database `node:sqlite` rather than Python/FastAPI so it runs seamlessly in a single runtime on port `3000`).

```text
Android Chrome / Tablet / Desktop Browser
                 │
                 ▼  (REST JSON + SSE Streaming)
       Express TypeScript Server (server.ts, port 3000)
        ├── Optional Access Token Guard (STUDYOS_ACCESS_TOKEN)
        ├── Document Pipeline (server/pipeline/)
        │     ├── Multer & Resumable Chunked Upload
        │     ├── Extractors: unpdf · mammoth · jszip · Gemini OCR
        │     ├── Configurable Chunker (size, overlap, page tracking)
        │     └── Hybrid RAG (cosine embeddings + lexical scoring)
        ├── AI Provider Registry (server/providers/)
        │     ├── Cloud: Gemini · OpenAI · Anthropic · OpenRouter · Custom
        │     └── Local: Ollama · Local OpenAI-Compatible Server
        ├── AES-256-GCM Credential Store (server/crypto.ts)
        └── Persistent Storage (./data/, private & gitignored)
              ├── studyos.db   (SQLite in WAL mode)
              └── documents/   (original uploaded files)
```

---

## Project Structure

```text
.
├── server.ts                      # Express entry point (API + Vite middleware / static dist)
├── server/
│   ├── config.ts                  # Storage paths, limits, MIME allowlist, path-safety helpers
│   ├── crypto.ts                  # AES-256-GCM encryption & SHA-256 hashing
│   ├── db.ts                      # SQLite schema, migrations, defaults & settings helpers
│   ├── prompts.ts                 # Study mode system prompts & RAG citation policy
│   ├── security.ts                # Provider URL validation & optional access-token guard
│   ├── pipeline/
│   │   ├── chunker.ts             # Configurable chunker preserving page & heading metadata
│   │   ├── extractors.ts          # PDF, DOCX, PPTX, TXT, MD, CSV & image OCR extractors
│   │   ├── processor.ts           # Background processing queue & re-indexing
│   │   └── rag.ts                 # Embedding generator & hybrid cosine/lexical retriever
│   ├── providers/
│   │   ├── types.ts               # Common AIProviderAdapter interface
│   │   ├── index.ts               # Provider registry & safe public serializer
│   │   ├── gemini.ts              # Google Gemini (@google/genai Interactions API)
│   │   ├── openaiCompatible.ts    # OpenAI, OpenRouter, custom & local OpenAI servers
│   │   ├── anthropic.ts           # Anthropic Messages API
│   │   └── ollama.ts              # Native Ollama server adapter
│   └── routes/
│       ├── documents.ts           # Folders, uploads, chunked uploads, preview, re-index
│       ├── chat.ts                # Conversations CRUD & SSE streaming endpoint
│       ├── study.ts               # Overview, workspaces, notes, flashcards, quizzes, history
│       └── settings.ts            # Providers, settings, storage stats, ZIP backup & restore
├── src/
│   ├── App.tsx                    # App shell, sidebar, Android bottom bar, theme & routing
│   ├── index.css                  # Tailwind v4 custom dark variant, fonts & KaTeX prose styles
│   ├── types.ts                   # Shared frontend TypeScript DTOs
│   ├── lib/api.ts                 # Typed API client with chunked uploader & SSE reader
│   ├── components/
│   │   ├── MarkdownRenderer.tsx   # Markdown + GFM + KaTeX + highlight.js + code copy
│   │   ├── ConfirmModal.tsx       # Accessible mobile-friendly confirmation sheet
│   │   └── ToastHost.tsx          # Non-blocking notification host
│   └── views/
│       ├── HomeView.tsx           # Study overview & quick study-mode launchpad
│       ├── LibraryView.tsx        # File library, uploads, folders & document viewer
│       ├── AssistantView.tsx      # Streaming AI chat, citations & Cloud/Local switcher
│       ├── WorkspacesView.tsx     # Subject/course workspaces & bookmarks
│       ├── NotesView.tsx          # Markdown/KaTeX note editor & preview
│       ├── FlashcardsView.tsx     # Active-recall flashcards & graded MCQ quizzes
│       ├── HistoryView.tsx        # Searchable study activity log
│       └── SettingsView.tsx       # Appearance, providers, local LLM, processing & backups
├── docs/
│   ├── DATABASE_AND_API.md        # SQLite schema & REST/SSE API reference
│   ├── AI_PROVIDERS_AND_OLLAMA.md # Cloud BYOK, Gemini, routing & Ollama LAN guide
│   └── ANDROID_AND_DEPLOYMENT.md  # Android Chrome usage, backups, security & deployment
├── .env.example                   # Environment variable template
├── CONTRIBUTING.md                # Guide for adding providers & extractors
└── LICENSE                        # MIT License
```

---

## Core Sections & Capabilities

| Section | What You Can Do |
| :--- | :--- |
| **Home** | See active Cloud/Local engine, indexed counts, recent documents and chats, and jump directly into any study mode. |
| **Study Library** | Upload individual, multiple, or large resumable files; organize into default/custom subject folders; filter and search; monitor indexing progress; preview original PDFs/images or extracted sections; rename, tag, assign workspaces, re-index, bookmark, and save sections as notes. |
| **AI Assistant** | Stream Markdown + LaTeX (`KaTeX`) + syntax-highlighted code; attach images/files; edit and regenerate prompts; stop generation; inspect clickable document page citations; save responses as notes; switch Cloud/Local models inline; choose **Docs Only**, **Docs + General**, or **General AI**. |
| **Workspaces** | Group courses, exams, or research topics with scoped documents, notes, conversations, flashcards, quizzes, and bookmarks. |
| **Notes** | Write and preview Markdown notes with equations and code blocks, linked directly to source documents and pages. |
| **Flashcards & Quizzes** | Generate flashcards from topics, notes, or documents; create cards manually; flip and track `new` / `review` / `understood` progress; generate and grade multiple-choice practice exams with explanations. |
| **Study History** | Search and filter recent AI queries, opened documents, notes, and quiz attempts; delete individual entries or clear all. |
| **Settings & Backup** | Toggle Light / Dark / System theme and font size; configure encrypted Cloud AI keys and task-specific model routing; connect and test Ollama/local servers; tune chunk size, overlap, OCR, and embeddings; export/restore ZIP backups; rebuild indexes; delete all data safely. |

### Specialized Study Modes

- **General** — open academic Q&A with optional document grounding.
- **Learn Mode** — progressive explanations tailored to Beginner, Intermediate, or Advanced depth.
- **Deep Study Mode** — comprehensive analysis connecting concepts and source references.
- **Quick Revision Mode** — concise high-yield notes, formulas, and recall points.
- **Exam Prep Mode** — practice questions, marking points, and detailed answer explanations.
- **Problem Solver Mode** — structured step-by-step derivations in LaTeX for STEM subjects.
- **Research Mode** — cross-document synthesis and comparisons with source-linked conclusions.

---

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons, `react-markdown`, `remark-gfm`, `remark-math`, `rehype-katex`, `rehype-highlight`, `katex`, `highlight.js`
- **Backend**: Node.js `>= 22`, Express 4, TypeScript (`tsx`), `zod`, `multer`, `jszip`
- **Document Processing**: `unpdf` (PDF), `mammoth` (DOCX), `jszip` (PPTX XML slides + backups), Gemini Vision OCR (images)
- **AI SDKs**: `@google/genai` (Interactions API + `gemini-embedding-2`) and native `fetch` adapters for OpenAI-compatible, Anthropic, and Ollama servers
- **Storage**: Built-in `node:sqlite` (`DatabaseSync`, WAL mode) + private local filesystem (`./data/documents/`)

---

## Quick Start

### Prerequisites

- **Node.js 22+** (required for built-in `node:sqlite`)
- **npm 10+** (or compatible package manager)

### Local Development

```bash
git clone <your-repo-url>
cd <your-repo-directory>
npm install
cp .env.example .env
# Optional: set GEMINI_API_KEY in .env (or configure other providers / Ollama in Settings)
npm run dev
```

Open `http://localhost:3000`.

### Production Build & Run

```bash
npm run lint     # TypeScript type-check (tsc --noEmit)
npm run build    # Build production frontend bundle to dist/
NODE_ENV=production npm start
```

---

## Environment Variables

Copy `.env.example` to `.env` and configure only what you need (never commit `.env`):

| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `GEMINI_API_KEY` | Optional | — | Server-side Google Gemini key for chat, OCR, and `gemini-embedding-2` embeddings. |
| `APP_URL` | Optional | `http://localhost:3000` | Public/hosted URL used for OpenRouter referral headers and self-reference. |
| `STUDYOS_ENCRYPTION_KEY` | Optional | Auto-generated `data/.master.key` | 32-byte hex or passphrase used to encrypt stored third-party API keys with AES-256-GCM. |
| `STUDYOS_ACCESS_TOKEN` | Optional | *(empty)* | When set, protects all `/api/*` data routes with a private bearer token (useful for remote hosting). |
| `STUDYOS_DATA_DIR` | Optional | `./data` | Override location for `studyos.db`, `documents/`, `tmp_uploads/`, and `.master.key`. |
| `STUDYOS_MAX_UPLOAD_MB` | Optional | `150` | Maximum permitted document upload size in megabytes. |
| `PORT` | Optional | `3000` | HTTP server listening port. |
| `HOST` | Optional | `0.0.0.0` | Network interface to bind (`127.0.0.1` recommended for strictly local-only use). |

---

## Detailed Documentation

- [**Database Schema & API Reference**](docs/DATABASE_AND_API.md) — SQLite tables, indexes, and all REST/SSE endpoints.
- [**AI Providers & Ollama Setup**](docs/AI_PROVIDERS_AND_OLLAMA.md) — Cloud BYOK keys, model routing, and connecting Ollama over LAN from Android.
- [**Android Usage, Backups & Deployment**](docs/ANDROID_AND_DEPLOYMENT.md) — Chrome on Android guide, backup/restore workflow, verification checklist, and security hardening.
- [**Contributing & Extending StudyOS**](CONTRIBUTING.md) — How to add new AI providers, document formats, or study modes.

---

## Security Summary

- Third-party API keys are encrypted at rest with **AES-256-GCM**, never sent back to the browser (only masked suffixes), never logged, and excluded from backup ZIP exports.
- All SQLite operations use parameterized prepared statements.
- Uploaded files live in a private directory (`./data/documents/`, mode `0700`) with strict path confinement and `X-Content-Type-Options: nosniff`.
- Outbound provider URLs block metadata endpoints and non-HTTP schemes; private/LAN URLs are permitted only for designated local LLM adapters (`ollama`, `local-openai`).
- `./data/` and `.env*` are listed in `.gitignore`.

---

## License

Released under the [MIT License](LICENSE).
