# AI Providers & Local LLM (Ollama) Setup Guide

StudyOS separates inference behind a common `AIProviderAdapter` interface (`server/providers/types.ts`) so you can switch between cloud APIs and local inference servers directly from the AI Assistant toolbar.

---

## Cloud Providers

Open **Settings → Cloud AI** to manage credentials. Personal keys are encrypted on the backend using **AES-256-GCM** before being stored in SQLite and are never sent back to browser JavaScript.

### 1. Google Gemini (Default)
- Works automatically when `GEMINI_API_KEY` is provided in the server environment (`.env` or AI Studio Secrets panel).
- Uses the `@google/genai` **Interactions API** (`ai.interactions.create`) for streaming chat and vision OCR, and **`gemini-embedding-2`** (`ai.models.embedContent`) for document vector embeddings.
- Default fast model: `gemini-helium`. Optional models include `gemini-3.5-flash-lite`, `gemini-4-neon`, and `gemini-4-carbon`.
- You can optionally save a personal override key in Settings.

### 2. OpenAI
- Base URL: `https://api.openai.com/v1`
- Supports chat streaming, model discovery (`/models`), and embeddings (`/embeddings`, e.g., `text-embedding-3-small`).

### 3. Anthropic
- Base URL: `https://api.anthropic.com/v1`
- Supports Claude Messages API streaming (e.g., `claude-3-5-sonnet-latest`, `claude-3-5-haiku-latest`).

### 4. OpenRouter
- Base URL: `https://openrouter.ai/api/v1`
- Gives unified access to multiple model vendors using one OpenAI-compatible key. StudyOS passes standard `HTTP-Referer` and `X-Title` headers automatically.

### 5. Custom OpenAI-Compatible Endpoint
- Point to any hosted compatible API (Groq, DeepSeek, Fireworks, Together, etc.) exposing `/chat/completions` and `/models`.
- Note: Private/loopback IP ranges are blocked on Cloud providers; use the **Local LLM** tab for localhost or LAN inference servers.

---

## Task-Specific Model Routing

In **Settings → Cloud AI → Task-specific model routing**, you can assign separate provider/model pairs for:
- General conversation
- Document analysis
- Mathematical reasoning
- Summarization & flashcards
- Embeddings (RAG)

---

## Local LLM Setup (Ollama & Local OpenAI Servers)

When using StudyOS on **Android Chrome**, local models do **not** run inside the mobile browser. Requests always follow:

```text
Android Chrome  ──►  StudyOS Backend  ──►  Ollama / Local Server (PC / Mac / Linux)
```

### Connecting Ollama

1. Install and run Ollama on your computer.
2. Pull a chat model (and optionally an embedding model), for example:
   ```bash
   ollama pull llama3.2
   ollama pull nomic-embed-text
   ```
3. If StudyOS runs on a **different device** on your LAN, configure Ollama to bind to your network interface:
   ```bash
   OLLAMA_HOST=0.0.0.0:11434 ollama serve
   ```
4. In StudyOS, open **Settings → Local LLM**:
   - **Ollama (Local)**: set Server URL to `http://localhost:11434` (same machine) or `http://192.168.1.X:11434` (LAN host).
   - Tap **Test Connection** to verify reachability and auto-populate discovered models.
   - Tap **Save Provider**.
5. In the **AI Assistant** toolbar, choose `[Local] Ollama (Local)` from the provider dropdown.

### Connecting LM Studio / vLLM / llama.cpp Server

1. Start the server's OpenAI-compatible endpoint (e.g., `http://localhost:1234/v1` for LM Studio).
2. Open **Settings → Local LLM → Local OpenAI Server**, enter the URL, test connection, and save.

### Local Privacy Guarantee

When a local provider is active:
- StudyOS will **never** silently fall back to a cloud API if the local server goes offline—it displays the real connection error so you stay in control.
- During RAG retrieval, cloud embedding APIs are skipped when the active chat provider is local (hybrid/semantic search still runs if embeddings were already stored locally).
