# Agent-Managed Session Focus Implementation Plan

> **For agentic workers:** Patchmill kernel run: execute inline with the
> `executing-plans` skill. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let agents announce, create, select, and promote session focus while
human hard locks control which switches are allowed.

**Architecture:** Keep the project catalog in `focus-store.mjs` and the session
binding in Pi history. Extend the session snapshot with private records and lock
state. Route agent actions through one extension transaction boundary that
announces before mutation, checks locks, and reconciles history. Publish only
complete catalog descriptors; reuse equivalent records on promotion.

**Tech Stack:** Pi TypeScript extension, JavaScript modules, YAML catalog,
`node:test`, `jiti`.

**Spec:** `docs/superpowers/specs/2026-12-10-issue-50-agent-managed-session-focus-design.md`.

**Plan inputs:** The spec above; no linked mockup or visualization exists in
this approved spec. `extensions/index.ts`, `extensions/focus-session.mjs`,
`extensions/focus-core.mjs`, `extensions/focus-store.mjs`,
`extensions/focus-runtime.mjs`, `tests/focus-extension.test.mjs`,
`tests/focus-session.test.mjs`, `tests/focus-store.test.mjs`, and `README.md`.

## Global Constraints

- Fresh sessions remain quietly unbound. Resume restores the current branch;
  fork copies a private snapshot, not shared mutable state.
- A nonempty reason appears visibly **before** each agent mutation and remains
  in session history. TUI/RPC `ctx.ui.notify` must return before mutation;
  print/JSON hosts without a synchronous visible channel fail closed.
- Only humans set, replace, or clear hard locks. A project lock permits only
  project-local subfocus switches. An exact subfocus lock prevents all agent
  switches outside that exact path.
- Keep `/focus use`, `/focus on`, `/focus new`, child binding, guard policy,
  and catalog revision checks working.
- No direct agent edits to catalog files, startup inference, bulk promotion,
  or cross-session sharing of temporary records.
- Do not treat a catalog descriptor as promoted until its atomic write
  completes. If binding persistence fails after publication, leave the
  complete shared record available for reuse, retain the prior binding, and
  report the partial success without claiming a completed promotion.
- Planning adds only this plan; implementation starts after a fresh review.
  The executor uses `executing-plans` inline and tests each production-
  behavior change first.

## Review Focus

- A catalog focus named like a private focus: promotion must reuse only a
  genuinely equivalent record, not merge unrelated work by name (Task 4).
- A project parent retired between session creation and promotion: the
  operation must fail without writing a subfocus elsewhere (Task 4).
- A tool guard that excludes focus tools: bypass focus declarations, never
  host registration or activation; an unavailable tool is blocked (Task 3).
- An announcement succeeds but the binding append fails: the prior binding
  stays active and history retains the attempted reason (Task 3).
- A fork from a locked, private session: the fork must inherit a copy of the
  lock and private records, with later changes isolated (Task 2).

## File map

- `extensions/focus-session.mjs`: validate and restore session-private records,
  active path, lock scope, and announcement receipts; copy these on fork.
- `extensions/focus-core.mjs`: create validated private records, select paths,
  compare promotion candidates, and map private fields into catalog input.
- `extensions/focus-store.mjs`: persist promotion through the existing catalog
  lock and atomic descriptor write; never publish a half-written descriptor.
- `extensions/index.ts`: register agent-facing tools, announce and reconcile
  each action, enforce human locks, and expose lock/unlock commands.
- `extensions/focus-runtime.mjs`: render private paths without fake catalog
  directories and retain effective parent/child guard behavior.
- `tests/focus-session.test.mjs`, `tests/focus-core.test.mjs`,
  `tests/focus-store.test.mjs`, `tests/focus-runtime.test.mjs`,
  `tests/focus-extension.test.mjs`: observable behavior and failure paths.
- `README.md`, `skills/focus/SKILL.md`, `skills/creating-focus/SKILL.md`:
  explain lifetime, tools, announcement, promotion, and human lock controls.

## Visual explanation

The order below separates private creation from durable publication.

```text
agent request + nonempty reason
  → validate target, parent, lock and catalog candidate (no writes)
  → visible announcement with old/new focus and reason
  → append history receipt + next private binding; reconcile branch
  → for promotion only: publish complete catalog record, then bind it
  → if binding fails after publication: report complete record for retry

human /focus lock project|exact → session lock; agent cannot change lock
human /focus unlock             → remove session lock
```

## Companion artifacts

None. The inline explanation is the smallest useful visual.

### Task 1: Private session records and path validation

**Files:** Modify `extensions/focus-session.mjs`, `extensions/focus-core.mjs`;
Test `tests/focus-session.test.mjs`, `tests/focus-core.test.mjs`.

**Interfaces:** Produce `createSessionFocus(binding, input, parentId = null,
now = new Date().toISOString())` returning `{ binding, path }` and
`selectSessionPath(binding, sessionId)` returning a validated path. Private
records live in `binding.sessionFoci`; each carries `kind`, identity, fields,
and an optional catalog `parentId`. Extend version 1 with optional fields and
normalize absent fields to empty values. Cap private records at 32 and their
serialized UTF-8 YAML at 32,000 bytes; reject oversized creation, restore,
and fork without truncation. Update `createLocalFocusBinding` to carry these
fields through every append. Session IDs must not collide with catalog IDs
within a path.

- [ ] **Step 1: Write failing tests.** `private session focus stays outside
  catalog`, `unparented focus and parented subfocus validate`, `invalid private
  path and oversized notes reject`, `33rd record and 32,001-byte private
  snapshot reject on create, restore, and fork`, `legacy v1 restores unchanged`.
  Assert `restoreFocusBinding` returns private records and normalized,
  immutable paths; assert catalog data is unchanged.
- [ ] **Step 2: Run** `node --test tests/focus-session.test.mjs tests/focus-core.test.mjs`.
  **Expected:** the new tests fail on the missing private-record interface.
- [ ] **Step 3: Implement** the signatures above and validation in
  `focus-session.mjs`/`focus-core.mjs`. Use session-scoped generated IDs,
  the new aggregate limits plus existing per-field limits, and the existing
  catalog normalization.
  Reject a parent that is not a selected durable project focus. An
  unparented private focus has no catalog parent and no project paths.
- [ ] **Step 4: Run** the same command. **Expected:** all tests pass.
- [ ] **Step 5: Commit** `feat: model session-private focus records`.

### Task 2: Session history and human hard locks

**Files:** Modify `extensions/focus-session.mjs`, `extensions/index.ts`;
Test `tests/focus-session.test.mjs`, `tests/focus-extension.test.mjs`.

**Interfaces:** Produce `canAgentSelect(binding, target)` and
`setHumanFocusLock(binding, scope)` where scope is `null`,
`{ kind: "project", focusId }`, or
`{ kind: "exact", focusId, subfocusId }`. Add `/focus lock project`,
`/focus lock exact`, `/focus unlock` to the command handler. Only commands
set locks. Preserve lock and private records on every local append, on
`session_tree`, and in `createForkedFocusBinding`; v1 history remains readable.

- [ ] **Step 1: Write failing tests.** `project lock permits its session
  children but blocks other projects`, `exact lock prevents agent switching`,
  `human selection is guidance without lock`, `fork copies private records
  and lock independently`, `resume restores lock and private records`, and
  `agent tools cannot unlock`. Check `/focus use`, `/focus on`, and `/focus new`
  still run under a human lock.
- [ ] **Step 2: Run** `node --test tests/focus-session.test.mjs tests/focus-extension.test.mjs`.
  **Expected:** new lock and fork cases fail.
- [ ] **Step 3: Implement** lock validation and command handling. When the
  human selects another focus, clear or replace an incompatible lock as an
  explicit human action, never silently through an agent path. Reject
  `project` lock without a durable parent and `exact` lock without an active
  subfocus.
- [ ] **Step 4: Run** the same command. **Expected:** all tests pass.
- [ ] **Step 5: Commit** `feat: persist human focus locks in sessions`.

### Task 3: Announced agent operations

**Files:** Modify `extensions/index.ts`, `extensions/focus-runtime.mjs`;
Test `tests/focus-extension.test.mjs`, `tests/focus-runtime.test.mjs`.

**Interfaces:** Register `focus_session_create` (name, optional goals, scope,
constraints, notes, optional `parentFocusId`, required reason),
`focus_session_select` (session focus ID, required reason), and
`focus_project_select` (project focus ID, optional subfocus ID, required
reason). Each `execute` returns a tool result with `isError` on rejection.
The extension owns one `announceAndBind(ctx, reason, oldPath, target,
operation)` boundary. `operation` does not mutate the catalog. In TUI/RPC,
call `ctx.ui.notify` and require it to return before any binding or catalog
mutation. In print/JSON mode (`ctx.hasUI === false`), reject the action:
queued Pi messages do not prove prior visibility. Append an announcement
custom entry with reason and old/new IDs before the binding entry; require
branch reconciliation and preserve the prior binding on append failure.
Focus tools bypass focus declarations only: verify the tool remains
host-registered and active before allowing it.

- [ ] **Step 1: Write failing tests.** `agent selection announces before
  binding`, `create and select announces before private record`, `print/JSON
  agent action fails closed without changing binding`, `empty reason and
  throwing notify leave binding untouched`, `failed append leaves old binding
  and records reason when possible`, `project/exact lock blocks
  operation`, `guard permits focus management but not unrelated tools`,
  `private path context never exposes catalog KB path`, `inactive focus
  tool is blocked despite focus declaration bypass`.
- [ ] **Step 2: Run** `node --test tests/focus-extension.test.mjs tests/focus-runtime.test.mjs`.
  **Expected:** the new agent-tool cases fail.
- [ ] **Step 3: Implement** the three tools, announcement ordering, and
  runtime rendering. For a private child retain its captured parent guard;
  for an unparented private focus use only private declarations. Do not
  create project directories or inject shared KB paths for private records.
- [ ] **Step 4: Run** the same command. **Expected:** all tests pass.
- [ ] **Step 5: Commit** `feat: announce agent focus changes before binding`.

### Task 4: Durable promotion without duplicate or partial records

**Files:** Modify `extensions/focus-core.mjs`, `extensions/focus-store.mjs`,
`extensions/index.ts`; Test `tests/focus-core.test.mjs`,
`tests/focus-store.test.mjs`, `tests/focus-extension.test.mjs`.

**Interfaces:** Register `focus_session_promote` (session focus ID, required
reason). Add `promoteSessionFocus(catalog, privateRecord, expectedParent)` to
core: compare normalized identity plus goals, scope, constraints, notes,
planningDocs, and refs within the correct parent; return either an existing
path or a complete `createFocus`/`createSubfocus` catalog result. The store
owns lock-protected candidate recheck and descriptor publication. Parent
revision/identity must match the captured parent. The extension announces
before any catalog write, publishes the complete record, and binds its durable
path only after publication. A binding failure leaves the prior binding and
reports the complete record ID for a safe retry; retry reuses that record.

- [ ] **Step 1: Write failing tests.** `promotion preserves private scope
  notes and description`, `equivalent candidate reuses project record`,
  `same name different scope does not merge`, `retired or stale parent rejects
  promotion`, `descriptor write failure leaves no partial record or binding`,
  `binding failure after complete publish retains private binding and retry
  reuses record`, `post-descriptor catalog failure re-reads the published
  record and retry reuses it`, `promotion announcement precedes catalog write`.
- [ ] **Step 2: Run** `node --test tests/focus-core.test.mjs tests/focus-store.test.mjs tests/focus-extension.test.mjs`.
  **Expected:** new promotion cases fail.
- [ ] **Step 3: Implement** candidate matching and promotion through
  `updateFocusCatalog`. Check the parent inside the catalog lock. If a
  post-descriptor step fails, re-read under the lock: return the complete
  published ID as partial success without rebinding, then reuse it on retry;
  never claim an incomplete descriptor was promoted. Do not write a starter
  wiki as a separate post-publication step. Keep the private source in
  history so the user can correct or retire its promoted catalog record
  with existing commands.
- [ ] **Step 4: Run** the same command. **Expected:** all tests pass.
- [ ] **Step 5: Commit** `feat: promote session focus into complete catalog records`.

### Task 5: Guidance and integration

**Files:** Modify `README.md`, `skills/focus/SKILL.md`,
`skills/creating-focus/SKILL.md`; Test existing `tests/*.test.mjs`.

**Interfaces:** No new public interface. Keep the existing `focus_create`
flow for `/focus new` and document the distinct agent-private default.

- [ ] **Step 1: Update documentation.** Name all three agent tools and
  promotion, give the announce-before-change rule, explain private
  resume/fork lifetime, and show `/focus lock project`, `/focus lock exact`,
  and `/focus unlock`. State that only a human hard lock limits agent choice.
- [ ] **Step 2: Verify documentation directly.** Inspect the examples
  against the registered tool schemas and command parser; do not add tests
  for literal Markdown or config strings.
- [ ] **Step 3: Run** `npm test && npm run typecheck`.
  **Expected:** both exit 0. Fix regressions in changed modules, not
  unrelated code.
- [ ] **Step 4: Commit** `docs: explain private focus and human locks`.

## Execution handoff

Execute task by task in this worktree with `executing-plans`. Watch each new
behavior test fail before implementing it. Run the full suite once at
integration and get a fresh whole-branch code review before the implementation
PR. Do not open a separate planning PR.

## Planning review

- Scope: approved issue #50 spec and this implementation plan against
  `origin/main` `191d203`, plus relevant extension and test code.
- Fresh read-only reviewer: `general-purpose` following the Patchmill
  planning-review brief, model `openai-codex/gpt-6-sol`, high thinking.
  Four blockers: headless announcement ordering, unbounded session records,
  ambiguous post-descriptor publication failures, and focus-tool guard
  bypassing host availability. All accepted and corrected in this plan.
- Scoped independent confirmation: `general-purpose`, same model, medium
  thinking; all four corrections verified against the approved spec, no
  remaining blocker. This is a planning review, not implementation proof.
- Reviewed body SHA-256 before this record: spec
  `a26efbe7e625c3b8001d20949ca19ef2f40e8db6b3df8bb8eec0957ca0e71fc3`,
  plan `c0e2fe90ba7c21a2b0f6891a706d4978ae12e04a75dca61b478ca87b8876e17f`.
- Outcome: `ready` for implementation. Print/JSON agents cannot switch
  focus until Pi provides a synchronous visible announcement channel;
  TUI/RPC agents can do so through `ctx.ui.notify`.
