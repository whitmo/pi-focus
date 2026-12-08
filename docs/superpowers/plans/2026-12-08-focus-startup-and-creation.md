# Focus Startup and Creation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Start Pi without a focus dialog, restore only the resumed session's binding, and make `/focus new` start with a two-field form before the agent questionnaire.

**Architecture:** Leave session-local binding storage intact. Move the new-focus TUI interaction into a small form module; `index.ts` only decides when to show it and passes submitted answers to the creation skill. Keep inference in an explicit, suggestion-only skill.

**Tech Stack:** TypeScript Pi extension, `@earendil-works/pi-tui` components, Node test runner, Markdown Pi skills, Patchmill issue workflow.

**Spec:** `docs/superpowers/specs/2026-12-08-focus-startup-and-creation-design.md`

## Global Constraints

- New sessions are quietly unbound; only the resumed session branch's valid binding restores, never a project-wide last focus.
- One immediate form contains Name and Description; cancellation or incomplete input makes no catalog or binding change.
- The questionnaire asks unanswered outcome, boundary, completion, and constraint questions together in one `ask_user_question` call; `focus_create` persists only after answers.
- `/skill:infer-focus` is opt-in, read-only, and suggestion-only; no automatic binding, creation, or startup invocation.
- Preserve headless creation behavior and existing session/fork semantics. Work in an isolated `pi-focus` worktree based on `whitmo/focus-conversational-new`.
- One PR total with eight existing branch commits plus spec, plan, config needed for Patchmill, and implementation. No generated run state or unrelated package changes.

## Review Focus

- Resume with invalid/missing binding: no dialog, context remains unbound (Task 2).
- Start with UI enabled but no catalog: no chooser or generated focus (Task 2).
- Cancel or submit whitespace-only form fields: no agent dispatch or writes, form reports required fields (Task 3).
- Non-ASCII name/description and narrow TUI: editable, safely rendered fields; submitted text intact (Task 3).
- Previously bound focus when creation dispatch fails: warning, prior binding unchanged (Task 3).

## File Map

- `extensions/index.ts`: startup routing, `/focus new` routing, and creation-skill dispatch; avoid unrelated command changes.
- `extensions/focus-form.ts`: one two-field TUI form and input validation; no catalog writes or agent calls.
- `tests/focus-extension.test.mjs`: startup/resume, dispatch and cancellation behavior using extension harness.
- `tests/focus-form.test.mjs`: keyboard/form submission, invalid fields, Unicode, narrow width.
- `skills/creating-focus/SKILL.md`: consume the submitted name and description before the remaining questionnaire.
- `skills/infer-focus/SKILL.md`: explicit, read-first inference guidance only.
- `README.md`: accurately describe quiet startup, form-based creation and the opt-in skill.

### Task 1: Patchmill issue preparation

**Files:** Patchmill configuration/skills required by `patchmill init` in `pi-focus`; this spec and plan. Exclude generated run state.

**Interfaces:** One hosted GitHub issue, one issue branch descended from `whitmo/focus-conversational-new`, and a Patchmill run with spec and plan reviewed interactively. `workflow.specApproval.required` and `workflow.planApproval.required` stay false so no separate planning PRs. The final PR targets up-to-date `main` and contains the eight earlier commits.

- [ ] **Step 1: Configure Patchmill** in the isolated `pi-focus` worktree, set up workflow labels, and run `patchmill doctor` → PASS.
- [ ] **Step 2: Create and label the hosted issue** with the spec's acceptance criteria; verify its URL and readiness before claiming it.
- [ ] **Step 3: Start its interactive issue run**, review the Patchmill spec/plan before approving continuation, and keep the issue branch rooted in the existing focus work. Tasks 2–4 guide the implementation phase; Task 5 is the final handoff.

### Task 2: Quiet startup and resume

**Files:** Modify `extensions/index.ts:238-261`, `tests/focus-extension.test.mjs` startup tests, and `README.md` lifecycle paragraph.

**Interfaces:** Consumes `restoreFocusBinding(ctx.sessionManager.getBranch())`; produces no new API. Do not change the `session_tree`, fork or `pi-focus:bind-child` handlers.

- [ ] **Step 1: Add failing tests.** Name tests `fresh startup with UI is silent and unbound` (assert `selectCalls === 0`, no user messages, `contextText(h) === ""`, one unbound local entry) and `resume without valid binding is silent` (assert no UI and unbound); extend valid-resume assertion to assert no UI.
- [ ] **Step 2: Run tests to see the startup test fail.** `node --test --test-name-pattern 'startup with UI|resume without valid binding' tests/focus-extension.test.mjs` → startup selects today.
- [ ] **Step 3: Remove the startup `handleChooser` call** in `extensions/index.ts`, retaining local binding append and existing resume restoration; correct README lifecycle text.
- [ ] **Step 4: Rerun targeted tests** with the same command → PASS; commit the startup change.

### Task 3: Immediate two-field new-focus form

**Files:** Create `extensions/focus-form.ts`, `tests/focus-form.test.mjs`; modify `extensions/index.ts:425-435,530-560`, `tests/focus-extension.test.mjs:766-815`, `README.md` command description.

**Interfaces:** Produce `showFocusForm(ctx: CommandContext, hint: string): Promise<{ name: string; description: string } | undefined>` using `ctx.ui.custom()` and Pi TUI `Input`/`Editor` components. Undefined means cancellation; keep the form open for incomplete values. `handleNew(ctx, pi, hint): Promise<void>` consumes it and sends `/skill:creating-focus` plus the submitted fields as labeled user input only after submit; no catalog writes until `focus_create`. Retain the existing headless dispatch when `!ctx.hasUI`. Route chooser creation and `/focus <query>` creation through the same function.

- [ ] **Step 1: Add failing form tests.** Simulate Name/Description edits, keyboard field switching, submit/cancel, blank values, Unicode, and width-limited render; assert exact returned values and `undefined` on cancel.
- [ ] **Step 2: Run** `node --test tests/focus-form.test.mjs` → FAIL before module exists.
- [ ] **Step 3: Implement the form.** Use one temporary custom screen with two clearly labelled text components, visible validation/cancel/submit controls, Pi keybindings, width-safe rendering and focus propagation; optional hint prefills description only. No persistence in this module.
- [ ] **Step 4: Run** `node --test tests/focus-form.test.mjs` → PASS.
- [ ] **Step 5: Replace extension harness tests** that currently prohibit input dialogs: assert `/focus new` and explicit chooser creation call the custom form first, submitted fields reach one skill message, cancellation sends none, and missing agent dispatch warns without changing a prior binding. Assert startup itself never triggers the chooser.
- [ ] **Step 6: Run** `node --test --test-name-pattern 'new focus|chooser|startup' tests/focus-extension.test.mjs` → FAIL for old handler.
- [ ] **Step 7: Wire `handleNew` and all callers** to await the form, preserve headless behavior, and adjust README command text.
- [ ] **Step 8: Run both targeted files** `node --test tests/focus-form.test.mjs tests/focus-extension.test.mjs` → PASS; commit the form change.

### Task 4: Focus skills and end-to-end handoff

**Files:** Modify `skills/creating-focus/SKILL.md`, `README.md`; create `skills/infer-focus/SKILL.md`; adjust only behavior tests that require updated skill dispatch.

**Interfaces:** The creation skill receives labeled user-supplied `name` and `description` from Task 3; use them without overwriting the user's name and infer answered questionnaire topics from description/context. The inference skill reads current binding/catalog/context; it suggests `/focus on` or `/focus use <id>`, never invokes `focus_create` or changes binding.

- [ ] **Step 1: Update creation skill** to treat form fields as user input, prevent duplicate prompting for answered topics, preserve existing cancellation/no-write semantics, and use `focus_create` once.
- [ ] **Step 2: Add the opt-in inference skill** with strong-match/ambiguous/no-match behavior and explicit user confirmation command; no startup hook.
- [ ] **Step 3: Update README** for `/skill:infer-focus`; check the skill frontmatter and referenced commands by direct inspection. No new tests for Markdown text per the project Testing Value Gate.
- [ ] **Step 4: Run** `npm test && npm run typecheck` → PASS; commit skill/docs changes.

### Task 5: Verify and hand off one PR

**Files:** No new source files; inspect the issue branch, spec, plan and PR.

**Interfaces:** One GitHub PR against `main` with linked issue, earlier focus commits and implementation; no separate planning PRs.

- [ ] **Step 1: Verify in the final issue worktree.** `npm test && npm run typecheck && git diff --check && git show --check HEAD` → PASS; inspect `git diff origin/main...HEAD --stat` and the full diff for unrelated changes and generated state.
- [ ] **Step 2: Confirm Patchmill opened the single PR** against up-to-date `main`, linked the issue and recorded the checks and exclusions; fix any review findings before handoff.
- [ ] **Step 3: Clean owned idle worktrees/branches** after handoff, leaving the currently loaded focus checkout untouched.
