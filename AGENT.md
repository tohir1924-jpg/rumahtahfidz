# AGENTS.md

## Tech Stack & Project Structure
- Frontend: Vanilla HTML, CSS, JavaScript (PWA with Service Worker & localStorage) or React + Tailwind CSS when specified.
- Backend & Edge: Cloudflare Pages, Cloudflare Workers, Cloudflare D1 (SQLite), Cloudflare Turnstile, and Google Apps Script (GAS) integrations.
- Typical layout: `src/` or `public/` (HTML/CSS/JS/components), `functions/` or `worker/` (Cloudflare Workers/API), `migrations/` or `db/` (D1 SQL scripts), and `gas/` or `scripts/` (Apps Script / automation).

## Scope & File Access
- Read only files relevant to the task; avoid scanning the whole repo or large files.
- Ignore heavy/generated directories: `node_modules/`, `dist/`, `build/`, `.wrangler/`, `coverage/`, `vendor/`, and lockfiles.
- Edit only files explicitly requested or directly required for the task.
- Do not reformat or rewrite untouched code, comments, or imports.

## Workflow
- For multi-file changes or unclear tasks, propose a concise plan (max 4 bullets) before editing files.
- Keep UI and logic modular; prefer small, targeted diffs over broad refactors unless asked.
- Keep this file concise; add only short, specific rules when a recurring waste pattern appears.

## Plan / Action Template (enforcement)
- Plan: Every task plan must be presented under a dedicated section named "Plan" with up to 4 bullet items. Each bullet is an atomic, concrete step.
- Action: Every code/data change must be described under a dedicated section named "Action" with numbered steps. Each step should specify the target files (paths) and the exact change type (edit/add/delete).
- Compliance check: If the response lacks Plan or Action sections or violates the bullet limit or explicit file references, respond with a concise correction citing the violated rule and do not perform edits.
- Output format guidance: When providing code diffs, include only the changed snippets in patch/diff format; do not reprint unchanged content.
- Reference: Always link back to this AGENT.md when planning or acting to ensure alignment.

## Commands & Testing
- Run targeted tests, builds, or linters for modified files rather than full suites by default.
- If a command, build, or test fails twice with the same error, stop and summarize the root cause and options instead of looping.

## Response Style
- Be concise and direct; skip filler and long explanations unless requested.
- Show only changed code snippets or diffs, never reprint unchanged full files.