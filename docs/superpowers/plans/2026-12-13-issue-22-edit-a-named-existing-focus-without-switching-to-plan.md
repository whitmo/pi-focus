# Named Focus Edit Implementation Plan

> **For agentic workers:** Execute inline with the installed
> `../executing-plans/SKILL.md` sibling of `patchmill-planning`. Track the
> steps with the checkboxes below. Keep the kernel's branch and worktree.

**Goal:** Edit a project focus or subfocus by ID without switching to it.

**Architecture:** Resolve the edit target in the existing slash command.
Share the field editor and catalog update between active and non-active
edits. Only an active-target save goes through the binding path.

**Tech Stack:** TypeScript extension, JavaScript catalog, Node `node:test`.

**Spec:** [Issue #22 design](../specs/2026-12-13-issue-22-edit-a-named-existing-focus-without-switching-to-design.md).
Read the whole spec, including its inline visual explanation. No separate
visualization or mockup is required.

## Global Constraints

- Do not add a chooser, new fields, headless editing, or session-only editing.
- Keep the exact active snapshot for active-target revision checks.
- Do not refresh any session state for a different catalog target.
- Keep existing validation, declaration parsing, and store behavior.
- Do not add a dependency, storage format, module, or public helper.

## Review Focus

- Active child, explicit parent: change catalog tools, not the captured guard.
- Concurrent catalog change during the editor: reject the stale submission.
- Explicit stale active target: do not substitute the latest catalog revision.
- Unbound or session-only active target: allow edits to named catalog records.
- Missing IDs, wrong parent, or extra tokens: never fall back to active edits.

## Task 1: Resolve and edit an exact target

**Files:**
- `extensions/index.ts`: `focus` command dispatch, `handleEdit`, `focusHelp`.
- `tests/focus-extension.test.mjs`: behavior through the registered command.
- `README.md`: syntax and effect on the session binding.

**Interfaces:** The existing command handler supplies the tokenized `rest`
and the active snapshot. Change the private signature to
`handleEdit(ctx: CommandContext, active: FocusPath | null, ids: string[], bindPath: BindPath): Promise<void>`.
Keep `findFocusPath`, `updateFocusCatalog`, `updateFocus`, `updateSubfocus`,
and `BindPath` unchanged. The public interface is `/focus edit` or
`/focus edit <focus-id> [subfocus-id]` in an interactive host.

- [ ] **Prepare dependencies.** Run `npm ci`. Expect a successful exit with
  no tracked dependency changes.

- [ ] **Write the command regressions.** Prefix test names with `focus edit`.
  Use `createCatalog`, `createHarness` with `hasUI: true`, `start`, `use`,
  and `bindChild` from `tests/focus-extension.test.mjs`. Drive the field
  picker and editor through the harness. Invoke
  `await h.commands.get("focus").handler(args, h.ctx)`. Read saved records
  with `findFocusPath(loadFocusCatalog(cwd), focusId, subfocusId)`.
  Use `t.after` to remove each temporary catalog.

  For a non-active save or rejected edit, capture branch, UI call count,
  and prompt context before the command. Assert:

  ```js
  assert.deepEqual(h.sessionManager.getBranch(), beforeBranch);
  assert.equal(h.uiChanges.length, beforeUiCount);
  assert.equal(contextText(h), beforeContext);
  assert.equal(h.userMessages.length, beforeMessageCount);
  ```

  | Test suffix | Setup, action, and assertions |
  | --- | --- |
  | `refreshes an active focus or subfocus` | With `alpha` active, submit `edit` and change Goals to `New goal`. With `alpha/alpha-child` active, first update the parent catalog goal to `New parent goal`. Then submit `edit alpha alpha-child` and change its Goals to `New child goal`. Assert the prefilled old goal, saved goal and revision 2, and one appended binding. Assert refreshed context with both `New parent goal` and `New child goal` for the child case. Assert no steering message. |
  | `updates a different focus` | With `alpha` active, submit `edit beta` and change Goals from `Beta goal` to `New beta goal`. Assert only Beta changes to revision 2. Assert no session effects. |
  | `updates the parent without refreshing its active child` | Bind `alpha/alpha-child`. Submit `edit alpha` and set Tool declarations from `read` to `write`. Assert only the parent revision advances. Invoke the registered `tool_call` hook before and after the edit. Assert `read` stays allowed and `write` stays blocked. Assert no session effects and no `setActiveTools` calls. |
  | `updates a named subfocus while unbound` | Start unbound. Submit `edit alpha alpha-child` and set Tool declarations to `bash, write`. Assert the child has `['bash', 'write']` and revision 2. Assert no session effects and unchanged parent revision. |
  | `rejects a concurrent non-active edit` | Bind `alpha`. In the `edit beta` editor callback, save `Peer goal` to Beta with its current revision, then return `My goal`. Assert the revision-2 peer value remains and the warning matches `/stale catalog revision/i`. Assert no session effects. |
  | `keeps the revision check for an explicit active target` | Bind `alpha`, then save `Peer goal` to its catalog entry. Submit `edit alpha`. Assert the picker title is `Edit focus: alpha` and the editor starts from `Alpha goal`. Assert the stale warning appears and the peer value remains. Assert no session effects. |
  | `rejects invalid catalog input` | Bind `alpha`. Submit `edit beta` and enter `'x'.repeat(201)` for Tool declarations. Assert the editor starts from `bash`. Assert the warning matches `/invalid activation metadata/i` and both Alpha and Beta remain unchanged. Assert no session effects. |
  | `rejects a bad selector or canceled edit` | Bind `alpha`. Try `edit missing`, `edit beta alpha-child`, and `edit alpha alpha-child extra`. Assert a warning and zero dialog calls for each. Run `edit beta` once with the picker canceled and once with the editor canceled. Assert unchanged records and no session effects. |
  | `does not treat a private record as a catalog match` | Create the durable subfocus `session-local` under `alpha` with name `Session local`. Register and activate `focus_session_create` in the harness. Bind `alpha`, then execute that tool with name `Local`, parent `alpha`, and a reason. Assert the private child has the same ID. Run `edit alpha session-local` and change Goals to `Catalog only`. Assert the durable child changes and the private binding, its snapshots, and its UI do not. |

- [ ] **Run the new tests before the change.** Run
  `node --test --test-name-pattern='^focus edit' tests/focus-extension.test.mjs`.
  Expect failures for named targets. The old handler ignores IDs.

- [ ] **Implement target resolution and save.** Pass `rest` to `handleEdit`.
  Warn on more than two IDs. Identify an active project path by the absence
  of `session: true` on both records. If necessary, add `session?: true`
  to the local record types. Without IDs, require this active project
  target. With IDs, compare the focus ID and nullable subfocus ID against
  that path. For an exact match, use the active snapshot. Otherwise use
  `findFocusPath(loadFocusCatalog(ctx.cwd), ids[0], ids[1] ?? null)`.
  Catch catalog lookup errors and warn before starting the picker.

  Keep one picker and editor. Keep `Edit focus` for the bare command.
  Use `Edit focus: <focus-id>` or
  `Edit focus: <focus-id> <subfocus-id>`. Hold the selected path through
  both dialogs. Pass `expected(target.subfocus ?? target.focus)` to the
  appropriate catalog update inside `updateFocusCatalog`. If the save
  targets the active project path, call `bindPath(ctx, savedPath, false)`
  with the path from the saved catalog. The bind path already updates
  status and title. Do not call `updateFocusStatus` separately. For a
  different target, skip binding and UI refresh completely. Keep the
  warning on failure and notify on success.

- [ ] **Document the command.** Add `/focus edit [<focus-id> [<subfocus-id>]]`
  to `focusHelp` and the README command list. Give examples for bare,
  root, and child edits in the README. Clarify the binding lifecycle:
  only an edit of the exact active target refreshes the calling session.
  Do not add tests for help strings or README text. Verify them directly
  against the tested syntax and behavior.

- [ ] **Run the new tests after the change.** Run the filtered test command
  again. Expect all `focus edit` tests to pass.

- [ ] **Run the workstream checks.** Run
  `node --test tests/focus-extension.test.mjs` and `npm run typecheck`.
  Expect no failures. The existing typecheck covers compact and form,
  not `index.ts`. The command suite imports and exercises `index.ts`.

- [ ] **Commit.** Stage only `extensions/index.ts`,
  `tests/focus-extension.test.mjs`, and `README.md`. Commit with
  `feat: edit named catalog foci without switching`. Expect a clean worktree.

## Integration

Run `npm test` before the implementation handoff. Expect no failures.
Use the inline execution skill for the final whole-branch review. Use the
canonical `reviewer` on `openai-codex/gpt-6-sol` with high thinking.

## Visual explanation

```text
Task 1: prove the command contract in the Pi harness (red)
    -> resolve and edit the target in extensions/index.ts
    -> document the command in help and README
    -> prove the same contract (green), then commit
Integration: full suite -> whole-branch review
```
## Planning review

Combined scope: this plan and the [issue #22 design](../specs/2026-12-13-issue-22-edit-a-named-existing-focus-without-switching-to-design.md).
Both passes used canonical `reviewer`, `openai-codex/gpt-6-sol`, high
thinking, base `05b38b7be35c70fe97829d482e4a5a7b49201272`.

### Initial pass

- Design body SHA-256: `16878c3d3b01b841f740d831ae221a71a1da157acdceb75802e1daf30bdafa4a`
- Plan body SHA-256: `68656567d5ea1b2a681555ce4440e39444ce5a098affdc9717bde8d26f463fbc`
- The reviewer traced `/focus` dispatch through the store and session
  binding paths. The existing tests can observe catalog, binding, and UI
  effects through the command harness. No blockers.
- S1 accepted: assert the explicit active picker title and the non-active
  tool editor prefill. Check both records on rejected activation input.
- S2 accepted: change the parent catalog record before the active child
  save. Check that both goals appear in the refreshed context.
- Limits: source and document inspection only. Dependencies were absent.

### Scoped confirmation

- Final plan body SHA-256: `c9548ebddd800c4183430adac51795ae02c2c50b9c85143369246aa62171f909`
- Final design body SHA-256: `16878c3d3b01b841f740d831ae221a71a1da157acdceb75802e1daf30bdafa4a`
- The reviewer confirmed that the revised assertions distinguish selector
  routing and whole-path refresh. The private-ID fixture fits the existing
  session record creation path. No new findings. No tests ran.
- Outcome: `ready`.
