# Android Chrome Usage, Backups & Deployment Guide

---

## Android Chrome Guide

StudyOS is designed mobile-first for Chrome on Android smartphones:

1. **Install as a home-screen web app**: Open your StudyOS URL in Chrome, tap **⋮ (Menu) → Add to Home screen**.
2. **Thumb-zone navigation**: The compact bottom bar gives one-tap access to **Home**, **Library**, **Assistant**, **Notes**, and **More** (Workspaces, Flashcards, History, Settings) with safe-area padding for gesture bars.
3. **Large uploads on mobile**: Select PDFs, slides, DOCX files, or camera photos directly from Android storage. Files larger than **6 MB** automatically upload in 4 MB chunks so browser memory stays low.
4. **Readable math & code**: Wide KaTeX equations and syntax-highlighted code blocks scroll horizontally inside their containers without breaking page width.
5. **Keyboard handling**: The viewport uses `interactive-widget=resizes-content` so the chat input stays cleanly accessible above the Android keyboard.

---

## Backup & Restore Guide

### Exporting a Backup

1. Go to **Settings → Storage & Backup**.
2. Click **Export Backup ZIP**.
3. StudyOS downloads `studyos-backup-YYYY-MM-DD.zip` containing:
   - `studyos-backup.json` (folders, workspaces, documents metadata, text chunks, conversations, messages, notes, flashcards, quizzes, quiz attempts, bookmarks, settings, and non-secret provider metadata).
   - `documents/` (original uploaded files).
4. **Security note**: Plaintext API keys and `data/.master.key` are intentionally **never** included in backup exports.

### Restoring a Backup

1. Go to **Settings → Storage & Backup**.
2. Click **Restore Backup** and select a previously exported `.zip` file.
3. Existing tables and files are restored safely using parameterized queries and path confinement checks.
4. Click **Rebuild Index** afterward if you want to regenerate vector embeddings with a newly configured embedding provider.

---

## GitHub Actions & GitHub Pages Link

This repository includes two workflows in `.github/workflows/`:
- **`ci.yml`** — runs TypeScript checking (`npm run lint`) and production build (`npm run build`) on every push and pull request.
- **`pages.yml`** — builds the static frontend with `VITE_BASE_PATH=/<repo>/` and publishes it to **GitHub Pages** (`https://<username>.github.io/<repo>/`).

To turn on your live GitHub link:
1. Push this repo to GitHub.
2. Open **Repository → Settings → Pages**.
3. Under **Build and deployment → Source**, select **GitHub Actions**.
4. Open the **Actions** tab and run **Deploy to GitHub Pages** (or push to `main`).
5. Your live frontend URL will appear in the workflow output and **Settings → Pages**.

Because GitHub Pages only hosts static frontend files, it cannot run SQLite or the Express API itself:
- Run the full backend anywhere using the included `Dockerfile` (Render, Railway, Fly.io, or your PC + Tailscale).
- Set `STUDYOS_ALLOWED_ORIGINS=https://<username>.github.io` on the backend.
- Open your GitHub Pages link on Android Chrome, paste your backend URL into the **Connect StudyOS Backend** prompt (plus your `STUDYOS_ACCESS_TOKEN` if enabled), and tap **Connect Workspace**.

---

## Deployment & Remote Access Security

### Local / Private Network Only

For strict single-device local use:

```bash
HOST=127.0.0.1 PORT=3000 NODE_ENV=production npm start
```

To reach StudyOS from an Android phone on the same Wi-Fi network, bind `HOST=0.0.0.0` (only on a trusted private network) and consider setting `STUDYOS_ACCESS_TOKEN`.

### Remote / Cloud Hosting

1. Build the frontend bundle:
   ```bash
   npm run build
   ```
2. Set environment secrets in your host:
   - `NODE_ENV=production`
   - `STUDYOS_ACCESS_TOKEN` — a long random string; enables bearer-token access control on every `/api/*` route (StudyOS renders a clean unlock screen without adding user accounts).
   - `STUDYOS_ENCRYPTION_KEY` — 64-character hex string (32 bytes) to encrypt stored personal provider keys consistently across container restarts.
   - `GEMINI_API_KEY` — optional server-side Gemini key.
   - `STUDYOS_DATA_DIR` — point to a persistent mounted volume so `studyos.db` and `documents/` survive container replacements.
3. Start the server:
   ```bash
   npm start
   ```

---

## Manual Verification Checklist

Before tagging a release or pushing major updates, verify:

- [ ] `npm run lint` passes with zero TypeScript errors.
- [ ] `npm run build` completes cleanly.
- [ ] `GET /api/health` returns `{"ok":true,"service":"studyos"}`.
- [ ] Uploading a text/PDF/DOCX/PPTX document reaches `status: "ready"` and displays extracted sections.
- [ ] Re-uploading the identical file triggers SHA-256 duplicate detection.
- [ ] AI Assistant streams responses, renders KaTeX (`$E = mc^2$`), and cites uploaded document pages.
- [ ] Switching to an unreachable local Ollama URL returns a clear error without silently calling a cloud model.
- [ ] Saving an AI response to Notes persists after a full browser refresh.
- [ ] Exporting a backup ZIP excludes API keys and restores cleanly.
