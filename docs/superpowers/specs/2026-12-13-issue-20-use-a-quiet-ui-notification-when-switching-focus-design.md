# Issue #20: Quiet focus switch acknowledgement

`/focus use` and `/focus on` currently send a “Return to this focus…”
message after a successful switch. This adds a user-style transcript
entry and prompts an answer the user did not ask for.

## Behavior

- `/focus use <id or name>` still captures the latest catalog revision.
  `/focus on` still restores the session's captured last focus path, even
  if the catalog has changed.
- After a successful binding change, show one info notification:
  `focus: <project focus name>`. This matches the argument-bearing
  `/skill:focus` notification. Do not send a conversation message.
- An unchanged binding does not produce a new notice. Invalid requests
  and persistence errors keep their existing warnings, without a success
  notice.
- Preserve binding persistence, footer and title updates, and tool
  policy. On the next model turn, the existing `before_agent_start` hook
  still appends `## Current Focus` and the associated context to the
  system prompt. Do not migrate hooks.

## Approaches and scope

Use the existing binding result to notify from the two command paths.
Changing the shared steering behavior instead also changes the chooser
and `/focus narrow`. Those paths, focus creation, skill input handling,
and agent-managed focus operations are out of scope.

This change uses the existing command, persistence, and Pi UI interfaces.
It does not change the architecture or domain model. Frontend design does
not apply: Pi still draws its standard terminal notification, footer,
and title. No layout or interaction changes are needed.

## Verification

Exercise both registered commands through the extension test harness.
Check for a single info notification and no user messages. Check the
persisted binding, footer and title, and system prompt after both paths.
Keep the existing persistence and tool-policy tests green.

## Visual explanation

```text
/focus use  -> latest catalog path  ┐
/focus on   -> captured last path  ──┴─> persist binding; refresh footer/title
                                         successful change -> UI notice only
next model turn -> before_agent_start -> system prompt + Current Focus
```
## Planning review

Both passes used `reviewer`, `openai-codex/gpt-6-sol` (high), at base
`05b38b7be35c70fe97829d482e4a5a7b49201272`.

**Initial pass:** Combined with the [implementation plan](../plans/2026-12-13-issue-20-use-a-quiet-ui-notification-when-switching-focus-plan.md).

- Reviewed spec SHA-256: `2cf6965e8ef43378f3a7bf1ab118a5ba5e116e3a05570ef4193e3a9c9eefba9b`
- Reviewed plan SHA-256: `7ba203034f57eaf2d66d4f6e0b50edfefa9ef7db294cac9ebec11e1a90084621`
- The reviewer inspected command routing, binding, provider context, tool
  policy, and extension tests. No findings required a spec edit.
- P1 (plan): Accepted. The plan now checks the new catalog revision after
  `use` and the retained revision after `on`.
- P2 (plan): Rejected. A diff check covers the untouched shared steering
  code and callers. No new test of their unchanged behavior is needed.

**Scoped confirmation:** The same [plan](../plans/2026-12-13-issue-20-use-a-quiet-ui-notification-when-switching-focus-plan.md)
was in scope. The spec was an unchanged input.

- Reviewed plan SHA-256: `9362f2224437c80b0e423de60f341202a3fd27e62579b52d3f564c0b8c9d6232`
- The reviewer confirmed that the added assertions resolve P1. No blockers
  remained. Both passes inspected source and inline diagrams only. Neither
  pass installed dependencies or ran tests.
- Final spec SHA-256: `2cf6965e8ef43378f3a7bf1ab118a5ba5e116e3a05570ef4193e3a9c9eefba9b`
- Outcome: `ready`.
