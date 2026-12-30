# Contributing & Extending StudyOS

StudyOS keeps core modules decoupled so new AI providers, document formats, and study modes can be added cleanly.

## Development Workflow

```bash
npm install
npm run dev      # Starts Express + Vite middleware on port 3000
npm run lint     # Runs tsc --noEmit
npm run build    # Produces dist/ production bundle
```

## Adding a New AI Provider

1. Create an adapter file in `server/providers/<name>.ts` implementing `AIProviderAdapter` (`server/providers/types.ts`):
   - `chat`
   - `streamChat`
   - `listModels`
   - `testConnection`
   - `embed` *(optional)*
2. Register the adapter in `getAdapter()` inside `server/providers/index.ts`.
3. Add a default seed entry and models in `seedDefaults()` inside `server/db.ts`.
4. Ensure outbound URLs pass `validateProviderBaseUrl()` from `server/security.ts`, and never log or return decrypted API keys.

## Adding a New Document Format

1. Add the lowercase file extension to `ALLOWED_EXTENSIONS` and `detectMimeFromExt()` in `server/config.ts`.
2. Add the parser branch in `extractDocumentContent()` inside `server/pipeline/extractors.ts`, returning `ExtractedSection[]` with `pageNumber` / `sectionHeading` metadata whenever available.
3. Add the extension to `ACCEPTED_TYPES` in `src/views/LibraryView.tsx`.

## Adding a New Study Mode

1. Add the mode identifier to `StudyMode` in `server/prompts.ts` and `src/types.ts`.
2. Define its system prompt instructions in `buildStudySystemPrompt()` (`server/prompts.ts`).
3. Add the mode to the Zod enum in `server/routes/chat.ts`.
4. Expose the mode button in `STUDY_MODES` (`src/views/AssistantView.tsx`) and optionally `STUDY_MODE_SHORTCUTS` (`src/views/HomeView.tsx`).

## Ground Rules

- Keep all database queries parameterized.
- Never commit `.env` files, API credentials, or `./data/` contents.
- Maintain responsive Light and Dark theme parity using Tailwind v4 `dark:*` classes.
- Keep mobile touch targets `>= 44px` and avoid horizontal overflow on narrow Android viewports.
