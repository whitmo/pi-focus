# Quiet Focus Switch Implementation Plan

> **For agentic workers:** Execute inline through the installed
> `executing-plans` skill. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Replace user-style messages from `/focus use` and `/focus on`
with a quiet notification.

**Architecture:** Both commands use the existing binding and status
updates. The command handler notifies after a successful change.

**Tech Stack:** TypeScript, Pi extension API, Node `node:test`.

**Spec and visual input:** [Issue #20 design and switch flow](../specs/2026-12-13-issue-20-use-a-quiet-ui-notification-when-switching-focus-design.md#visual-explanation).

## Global Constraints

- Show one info notification: `focus: <project focus name>`.
- Do not send a conversation message for `/focus use` or `/focus on`.
- Preserve persistence, footer, title, `before_agent_start`, and tool policy.
- Preserve chooser, `/focus narrow`, creation, skill input, and agent behavior.

## Review Focus

- A repeated command does not announce an unchanged binding.
- After a catalog edit, `on` restores the captured revision and `use`
  captures the new revision.
- An append error can leave a new entry. Reconcile that entry but do not
  announce success.

### Task 1: Acknowledge the two commands through the UI

**Files:** Modify `extensions/index.ts` and `tests/focus-extension.test.mjs`.
No new module, public interface, or dependency is needed.

**Interfaces:** Use the existing `BindPath` and `BindCatalogFocus`
callbacks. `false` suppresses steering and the return value reports a
successful binding change. Make the private `handleUse(ctx: CommandContext,
idOrName: string, bindCatalogFocus: BindCatalogFocus): Promise<boolean>`
return the binding result.

- [ ] **Write the regression assertions.** In `focus context stays hidden
  in the system prompt instead of adding transcript messages`, enable
  the test UI with `{ hasUI: true }`. After `await use(h, "alpha")`, add:

  ```js
  assert.deepEqual(h.userMessages, []);
  assert.deepEqual(h.notices, [{ message: "focus: Alpha", level: "info" }]);
  assert.equal(restoreFocusBinding(h.sessionManager.getBranch()).binding.active.focus.id, "alpha");
  assert.equal(h.status.get("focus"), "focus:Alpha");
  assert.deepEqual(h.uiChanges.filter(({ key }) => key === "title").at(-1), { key: "title", value: "pi — Alpha" });
  assert.match(contextText(h), /## Current Focus/);
  await use(h, "alpha");
  assert.equal(h.notices.length, 1);
  assert.deepEqual(h.userMessages, []);
  ```

  In `drop unbinds a top-level focus non-destructively and resume/on
  restores its captured last snapshot`, enable the UI on `resumed`.
  After `on`, reuse the same notice, message, status, title, and context
  assertions with `resumed`. Keep the existing snapshot comparison.
  Invoke `on` again and check that both message counts remain unchanged.

  In `commands use captured last, reconcile append outcomes, and complete
  catalog IDs`, save the result of the existing catalog update as
  `edited`. Keep the existing `on` assertions for the captured revision.
  Then use the same ID again and check that it captures the catalog edit:

  ```js
  await use(h, "alpha");
  assert.equal(restoreFocusBinding(h.sessionManager.getBranch()).binding.active.focus.revision, edited.focus.revision);
  assert.match(contextText(h), /new disk value/);
  ```

  Clear `h.notices` before the failing `use beta` call. Keep the existing
  persistence warning and reconciled binding assertions.
  Add `assert.equal(h.notices.some(({ level }) => level === "info"), false)`
  and `assert.deepEqual(h.userMessages, [])` after the call.

- [ ] **Run the extension tests before the fix.** Install locked dependencies
  with `npm ci` if absent. Run `node --test tests/focus-extension.test.mjs`.
  Expected: the switch assertions fail because the old command sends a
  user message.

- [ ] **Change the two command paths only.** Combine `on` and `use` in
  one command branch. For `on`, keep the missing-last warning and call
  `bindPath(ctx, last, false)`. For `use`, keep `handleUse`'s lookup and
  warning, return `false` on a miss, and return
  `bindCatalogFocus(ctx, focus.id, null, false)` otherwise. After either
  command returns `true`, read the reconciled active path from `current`
  and call `ctx.ui.notify` with its project focus name and level `info`.
  Leave the shared steering paths and `sendFocusMessage` intact.

- [ ] **Run the extension tests again.** Run
  `node --test tests/focus-extension.test.mjs`. Expected: all pass.

- [ ] **Run the existing checks.** Run `npm test` and `npm run typecheck`.
  Expected: both exit zero. Inspect the diff to check that the provider
  hook, persistence, tool guard, and other command paths are unchanged.
  The new tests cover observable switch regressions, not source or docs.

- [ ] **Commit the behavior and tests.**

  ```bash
  git add extensions/index.ts tests/focus-extension.test.mjs
  git commit -m "Use quiet notifications for focus use and on"
  ```

## Visual explanation

```text
extension tests: compare use/on revisions; pin notices and errors
  -> command handler: stop steering; notify after successful binding
  -> extension tests, full suite, typecheck, and diff check
  -> commit behavior and tests together
```
## Planning review

Both passes used `reviewer`, `openai-codex/gpt-6-sol` (high), at base
`05b38b7be35c70fe97829d482e4a5a7b49201272`.

**Initial pass:** Combined with the [spec](../specs/2026-12-13-issue-20-use-a-quiet-ui-notification-when-switching-focus-design.md).

- Reviewed plan SHA-256: `7ba203034f57eaf2d66d4f6e0b50edfefa9ef7db294cac9ebec11e1a90084621`
- Reviewed spec SHA-256: `2cf6965e8ef43378f3a7bf1ab118a5ba5e116e3a05570ef4193e3a9c9eefba9b`
- The reviewer inspected the command routing, shared binder, prompt and
  policy hooks, and extension test harness.
- P1: Accepted. Task 1 now checks the new revision and prompt after
  `use`, after the existing assertions for the captured `on` revision.
  The review focus and diagram show both revisions.
- P2: Rejected. The task keeps the shared steering implementation and
  callers untouched. The planned diff check covers that boundary.

**Scoped confirmation:** Rechecked P1 against the same spec as input.

- Input spec SHA-256: `2cf6965e8ef43378f3a7bf1ab118a5ba5e116e3a05570ef4193e3a9c9eefba9b`
- The reviewer confirmed the assertions cover the catalog edit. The review
  found no remaining blockers. Neither pass installed dependencies or
  ran tests. Both inspected the source and inline diagrams.
- Reviewed and final plan SHA-256: `9362f2224437c80b0e423de60f341202a3fd27e62579b52d3f564c0b8c9d6232`
- Outcome: `ready`.
