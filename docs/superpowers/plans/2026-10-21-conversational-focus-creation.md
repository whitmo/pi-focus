# Conversational Focus Creation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace fixed creation prompts with agent-led focus and starter wiki creation.

**Architecture:** Commands hand off to an explicitly invoked skill. A model-callable `focus_create` tool writes validated catalog metadata and an initial KB page using existing storage, then binds the session.

**Tech Stack:** Pi extension TypeScript, TypeBox, JavaScript storage helpers, node:test.

**Spec:** `docs/superpowers/specs/2026-10-21-conversational-focus-creation.md`

## Global Constraints

- Keep existing descriptor and KB formats and session-local binding.
- Ask only meaningful missing questions; allow the user to skip.
- Persist a substantive starter wiki and bind only after creation.
- Do not change the old `/focus on` worktree.

## Review Focus

- Empty/whitespace wiki: reject before catalog mutation.
- No `sendUserMessage` capability: warn without creating anything.
- Creation from chooser or `/skill:focus` input: reach the same agent flow.
- Restricted active focus: allow focus management, not unrestricted tool use.
- Persistence failure: report failure rather than claim a new bound focus.

---

### Task 1: Agent handoff

**Files:** `extensions/index.ts`, `skills/creating-focus/SKILL.md`, `package.json`, `README.md`, `tests/focus-extension.test.mjs`.

**Interfaces:** `/focus new [hint]` and chooser Create dispatch `/skill:creating-focus [hint]` once; skill calls `focus_create` after conversation.

- [x] Add failing extension tests for command, chooser, existing skill input, and no-send capability.
- [x] Run `node --test tests/focus-extension.test.mjs` and confirm failure.
- [x] Implement handoff, skill, package discovery, and concise operator guidance.
- [x] Run the focused tests and typecheck.

### Task 2: Focus creation tool

**Files:** `extensions/index.ts`, `tests/focus-extension.test.mjs`.

**Interfaces:** `focus_create({name, goals?, scope?, constraints?, planningDocs?, refs?, wiki})`; returns bound focus ID and wiki path, or an error.

- [x] Add failing tests for metadata+KB+binding, empty wiki, and guard behavior.
- [x] Run focused tests and confirm failure.
- [x] Register `focus_create`, validate input, use existing catalog/KB APIs, bind only after writing the KB.
- [x] Run focused tests, `npm run typecheck`, `npm test`, and `git diff --check`.
- [x] Commit this work on the named branch.
