# `/focus up` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use the installed
> `.patchmill/skills/executing-plans/SKILL.md` for inline execution.
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Return from an active subfocus to its captured parent without
changing `/focus drop` or removing data.

**Architecture:** Add a branch to the existing `/focus` handler. The
focus module owns transitions. Reuse its private `appendLocal` seam for
persistence and status, and leave tool enforcement in `tool_call`.

**Tech Stack:** TypeScript extension, Node.js `node:test`, npm.

**Spec:** [Issue #21 design](../specs/2026-12-13-issue-21-add-an-explicit-command-to-remove-the-active-sub-design.md),
including its inline state sketch.

## Global Constraints

- Use the captured parent, not the current catalog entry.
- Only an active subfocus can change the binding via `/focus up`.
- Keep `/focus drop`, focus files, storage formats, and tool rules unchanged.
- Use existing Pi dependencies. Add no module, adapter, or public seam.

## Review Focus

- A retired or changed catalog parent is not the captured parent.
- A stricter child declaration stops applying, but inactive tools stay inactive.
- The last subfocus in an off session is not an active subfocus.
- A session-only subfocus remains available after an exact lock clears.
- An append error after leaf advance can leave the parent persisted.

## Task 1: Add and document the child-only command

**Files:**
- Modify: `extensions/index.ts` (`SUBCOMMANDS`, `/focus`, `focusHelp`).
- Test: `tests/focus-extension.test.mjs` (registered command harness).
- Modify: `README.md` (Commands).

**Interfaces:**
- Consumes: `appendLocal(ctx: CommandContext, active: FocusPath | null,
  last?: FocusPath | null): ReturnType<AppendAndReconcile>` and the
  current `FocusBindingV1`. The default `last` is `active`.
- Produces: `/focus up` through the existing
  `handler(args: string, ctx: CommandContext): Promise<void>`.
  The existing Pi host and in-process harness supply the adapters for
  that command seam. Keep persistence and reconciliation private for
  locality. This reuses the depth of the binding path instead of
  duplicating host and session behavior.

- [ ] **Prepare dependencies.** Run `npm ci` if dependencies are absent.
  Expected: exit zero with no tracked dependency changes.

- [ ] **Write failing behavior tests.** Place these by the `/focus drop`
  tests. Use `createCatalog`, the existing harness, and temporary cleanup.

  **`up restores the captured parent and preserves child data`**:
  Use `seedFocusData`. Before binding `alpha-child`, update its
  declaration to `activation: { tools: [] }` with its current identity
  and revision. Use the existing `bindChild` helper in two sessions.
  Use a headless caller with `isIdle: false`. Edit the catalog parent
  goals and tools, then retire it as in the `/focus drop` test. Capture
  the peer branch and project file bytes after the edit and retirement.
  Clear caller notices and UI history before invoking `up`. Use
  `toolCall` below for the caller's `tool_call` hook and context.

  ```js
  assert.equal(toolCall("read").block, true); // before up
  // Invoke the registered handler with "up".
  assert.deepEqual(saved.active, { focus: original.focus, subfocus: null });
  assert.deepEqual(saved.last, saved.active);
  assert.deepEqual(focusFiles(cwd), files);
  assert.deepEqual(peer.sessionManager.getBranch(), peerBefore);
  assert.equal(h.waitForIdleCalls, 1);
  assert.equal(h.status.get("focus"), "focus:Alpha");
  assert.ok(h.uiChanges.some(({ key, value }) => key === "title" && value === "pi — Alpha"));
  assert.match(contextText(h), /Alpha goal/);
  assert.doesNotMatch(contextText(h), /Subfocus:|New parent goal/);
  assert.equal(toolCall("read"), undefined);
  assert.equal(toolCall("bash").block, true);
  h.activeTools = ["bash", "write"];
  assert.match(toolCall("read").reason, /not active/);
  assert.equal(h.setActiveToolsCalls, 0);
  assert.deepEqual(h.userMessages, []);
  assert.deepEqual(h.notices.at(-1), { message: "focus: returned to Alpha (alpha)", level: "info" });
  // Start a fresh harness on the caller's branch with reason "resume".
  assert.deepEqual(restoreFocusBinding(resumed.sessionManager.getBranch()).binding.active, saved.active);
  assert.doesNotMatch(contextText(resumed), /Subfocus:/);
  ```

  **`up without an active subfocus is a no-op`**: Use a headless
  harness and test startup off, `use alpha`, and off after binding
  `alpha-child`. For the last case, use a fresh harness so `bindChild`
  does not conflict with an active binding. For each state, snapshot
  the branch and files. Clear notices and UI history before invoking
  `up`.

  ```js
  assert.deepEqual(h.sessionManager.getBranch(), branch);
  assert.deepEqual(focusFiles(cwd), files);
  assert.deepEqual(h.uiChanges, []);
  assert.deepEqual(h.notices, [{ message: "focus: no active subfocus", level: "info" }]);
  ```

  **`up preserves a session-only subfocus and applies human lock rules`**:
  Use the TUI harness and `focus_session_create` setup from the existing
  hard-lock test. Test `lock project` and `lock exact` in separate
  fixtures. Set the project lock before creation or the exact lock
  after creation. Capture the binding before `up`. After these
  assertions, select the same child with `focus_session_select` and
  assert that its captured subfocus is active again.

  ```js
  assert.deepEqual(saved.active, { focus: before.active.focus, subfocus: null });
  assert.deepEqual(saved.sessionFoci, before.sessionFoci);
  assert.deepEqual(saved.hardLock, scope === "project" ? before.hardLock : null);
  // After focus_session_select with a reason and the saved child ID:
  assert.deepEqual(reselected.active.subfocus, before.active.subfocus);
  ```

  **`up reports a binding append failure without claiming success`**:
  Bind a catalog child in a fresh harness for each failure point. Use
  `throwBeforeAppend` and `throwAfterAppend` as in the `/focus drop`
  persistence tests. Clear notices before `up`.

  ```js
  assert.match(h.notices.at(-1)?.message ?? "", /persistence failed/i);
  assert.equal(h.notices.some(({ level }) => level === "info"), false);
  assert.deepEqual(saved.active, afterAppend ? { focus: original.focus, subfocus: null } : original);
  assert.equal(/Subfocus:/.test(contextText(h)), !afterAppend);
  ```

- [ ] **Run the new tests before the change.** Run
  `node --test --test-name-pattern='^up ' tests/focus-extension.test.mjs`.
  Expected: failures on the new command assertions. The old handler
  rejects `up` headlessly and treats it as a chooser query in the TUI.

- [ ] **Implement the command.** Add `up` to the command description,
  `SUBCOMMANDS`, and the non-interactive allowlist. Add an `up` branch
  next to `drop` in the registered handler. If no subfocus is active,
  notify `focus: no active subfocus` at info level and return. Otherwise
  call `appendLocal(ctx, { ...active, subfocus: null })` with the captured
  path. If `.ok` is true, notify
  `focus: returned to ${active.focus.name} (${active.focus.id})` at info
  level. Do not look up the catalog, steer, or edit the `drop` branch.

- [ ] **Document the command.** Add `/focus up` to `focusHelp()` and the
  README Commands list. State that it restores the captured parent,
  changes nothing without an active subfocus, and preserves data. Keep
  the `/focus drop` text unchanged.

- [ ] **Run verification.** Run `node --test tests/focus-extension.test.mjs`
  and `npm run typecheck`. Expected: the new `up` and existing `drop`
  tests pass, and type checking exits zero. At whole-branch integration,
  run `npm test`. Inspect `up` completion, the command description,
  README, and help together. No new tests assert literal help or README
  text. The behavioral tests pass the Testing Value Gate because they
  catch erroneous unbinds, data writes, and tool-policy regressions.

- [ ] **Commit.** Stage the three task files. Commit as
  `feat: add child-only /focus up command`.

## Visual explanation

```text
One task on the issue branch
  command harness: add behavior tests -> observe failure
  focus handler: guard -> reuse existing parent binding path
  README and help: document up separately from drop
  verify focused tests and types -> commit -> whole-branch review
```

## Planning review

### Initial pass

- Scope: this plan and the [design](../specs/2026-12-13-issue-21-add-an-explicit-command-to-remove-the-active-sub-design.md), including both inline sketches.
- Reviewer: `reviewer`, `openai-codex/gpt-6-sol`, high thinking.
- Base: `05b38b7be35c70fe97829d482e4a5a7b49201272`.
- Reviewed plan body SHA-256:
  `2d6af601c3339e9a9527beed4d29de384890e7ab08307a5fd9ad731522773ef1`.
- Reviewed design body SHA-256:
  `737eb1a237e43f2e1cb897f18502fdbc0d9bc5756e79fb65ec52a282d565a2db`.
- Final plan body SHA-256:
  `452750805e025e04bf3e93790030a7b7edffb52f768ed35eaefe09530b723a1b`.
- Final design body SHA-256:
  `f140c029ffbc90c64e8c96dadd4988b2a1af1b926c6c20f2ee21eb20d4555c21`.
  Only the line breaks before the review records changed.
- Survey: the existing command harness exercises session appends,
  resume, and file preservation. The proposed tests use the same seam.
- Findings and dispositions: none. The task and sketch agree with
  the design. No module or port needs to change.
- Limits: the reviewer used the supplied issue discussion. The 66
  existing focused tests passed. The reviewer did not run the proposed
  tests or inspect a rendered UI.
- Confirmation: not needed. Outcome: `ready`.