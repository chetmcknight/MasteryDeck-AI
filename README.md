# Mastery Deck AI

A study deck generator using Gemini 3.5 Flash-Lite on a dedicated unbilled Gemini project. The frontend talks to its own server; the Gemini key stays in the server environment. There is no paid model or search fallback.

## Deck library

Generated decks are saved automatically in `study_deck_library_v1` in this browser's local storage. The library supports search, rename, reopen, delete, and saved review progress. Reopening and reviewing decks do not call Gemini. Existing sessions migrate into the library on first load. Clearing the subject leaves saved decks intact. Clearing browser storage removes them; decks are not synced across devices.

## Usage meters

`GET /api/usage` reports shared app request attempts today, requests in a rolling 60-second window, and input tokens for those requests. Counters persist in a private Google Cloud Storage object and use generation preconditions to prevent lost updates across server instances. The ledger stores request IDs, timestamps, and input token counts; it stores no study topics or deck contents.

- Configured limits: 500 requests/day, 15 requests/minute, and 250,000 input tokens/minute.
- Daily requests reset at midnight in `America/Los_Angeles`, including daylight saving changes.
- Input tokens come from Gemini's `usageMetadata.promptTokenCount` after the response. Unreported token counts are explicitly marked.
- Failed forwarded requests count as attempts. This is conservative app accounting, not a replacement for Google's quota dashboard.
- Tracking starts with this deployment. Earlier requests and direct calls outside the app are excluded.
- The UI refreshes every 15 seconds while visible and after AI requests. Saving or reopening decks does not consume AI quota.
- Daily and request-per-minute limits are checked atomically before forwarding a request. Google enforces the final project quotas.

The Gemini project is `mastery-deck-free-570795` (billing disabled). The Cloud Run service and usage storage remain in `gen-lang-client-0626258694`. Free-tier inputs and outputs may be used by Google to improve its products. Source links are suggestions from model knowledge and need independent checking; live web search is disabled.

## Development

Requires Node.js 22 or later and access to the usage storage bucket through Google application-default credentials.

1. Run `npm ci` and `npm ci --prefix server`.
2. Configure the server environment: `API_KEY` (Gemini key from the unbilled project), `USAGE_BUCKET` (private counter bucket), and optionally `PORT` (default 8080). Never put a live key in browser code or commit it.
3. Start the server with `npm start --prefix server`.
4. Start Vite with `npm run dev`. Vite proxies `/api/` and `/api-proxy/` to localhost:8080.

Build and typecheck with `npm run build` and `npx tsc --noEmit`. Run counter tests with `npm test --prefix server`.

## Deployment

The root Dockerfile builds the frontend and serves it together with the API. Build from the repository root with Google Cloud Build and deploy the resulting image to Cloud Run. Preserve the server's `API_KEY` and set `USAGE_BUCKET` to the existing private bucket. The service account needs read/write access to `services/mastery-deck-ai/usage/ledger.json`. No source-asset volume mount is needed by this image.

Deploy a revision with no traffic first; verify `/api/usage`, generation, saving, and reopening before routing production traffic. Keep the previous revision for rollback.
