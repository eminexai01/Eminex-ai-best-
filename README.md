# Eminex AI — Your AI Business Partner

Eminex AI is a full-stack AI business operating and intelligence platform built with React, TypeScript, Tailwind CSS, Express, Vite PWA, and the Google Gemini API (`@google/genai`).

## Architecture Overview

- **Frontend (`src/`)**: React 19 + TypeScript + Tailwind CSS v4 (Midnight Navy Dark & Clean Light themes controlled in Settings).
- **Backend (`server.ts`, `src/server/`)**: Express API server on port `3000` handling authentication (`scrypt` password hashing, HMAC-SHA256 `HttpOnly` + Bearer sessions), Business Memory assembly, rate limiting, subscription entitlements, Flutterwave-ready webhook billing, Admin authorization, and server-side Gemini AI calls.
- **AI Abstraction (`src/server/ai/`)**: Provider-agnostic `AIProvider` interface (`GeminiAIProvider` default) + `AIService` injecting structured Business Memory (`BusinessProfile`, `Goals`, `Strategies`, `ActionPlans`, `HealthDimensions`).
- **Database Schema (`supabase/migrations/001_initial_schema.sql`)**: Normalized PostgreSQL/Supabase migration schema with Row Level Security (RLS) policies, paired with an atomic server-side persistence store (`.data/eminex-db.json`) for zero-config execution.
- **PWA (`vite-plugin-pwa`)**: Installable Progressive Web App with Web App Manifest, Workbox caching, PNG icon suite (`192x192`, `512x512`, `maskable`, `apple-touch-icon`), and offline UI status indicator.

## Core Capabilities

- **MVP 1**: Executive Landing Page, Authentication (signup, login, logout, password visibility toggle, reset flow), Guided Onboarding (skippable optional steps), Business Profile, AI Business Counselor (conversation history, search, rename, delete, save insight, action conversion, Markdown export), and 4 AI Business Tools (Ideas, Marketing Content, Business Advice, Business Analysis).
- **MVP 2**: 15-section Business Intelligence Dashboard, transparent 10-dimension Business Health Score, Root-Cause Diagnosis Engine, 7-discipline Strategy Engine with 1-click Action Plan conversion, Action Plans tracker, Goals & Progress tracking, and Marketing/Sales/Operations workbenches.
- **MVP 3 & Platform**: Document Intelligence (summary, findings, risks, document Q&A), Research & Periodic Business Reviews, Business Memory JSON export, 11-section Settings, centralized Entitlements (`FREE`, `PRO`, `BUSINESS`, `PROFESSIONAL`, `ENTERPRISE`), Flutterwave-ready Checkout & Webhook verification, Admin Dashboard, and Security Audit Logging.

## Environment Variables

See `.env.example` for all supported configuration variables:
- `GEMINI_API_KEY` (required server-side for Gemini AI calls)
- `APP_URL` (hosting URL for callbacks)
- `EMINEX_SUPPORT_EMAIL` (optional public support contact address)
- `EMINEX_ADMIN_PASSCODE` (optional server-side Super Admin verification passcode)
- `FLUTTERWAVE_SECRET_KEY` & `FLUTTERWAVE_WEBHOOK_HASH` (optional Flutterwave billing verification)
- `SUPABASE_URL` & `SUPABASE_SERVICE_ROLE_KEY` (optional external Supabase project configuration)

## Development & Verification

```bash
npm run dev      # Start Express + Vite dev server on port 3000
npm run lint     # TypeScript type-check (tsc --noEmit)
npm run build    # Production Vite + PWA bundle
npm run start    # Serve production build via server.ts
npx tsx --test tests/core.test.ts  # Run backend security & entitlement tests
```
