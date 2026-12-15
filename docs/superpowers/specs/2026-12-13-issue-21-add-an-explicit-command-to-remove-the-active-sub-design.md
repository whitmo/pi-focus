# Issue #21: Return from a subfocus with `/focus up`

## Intent and scope

`/focus up` returns the current session from an active subfocus to its
captured parent. It never unbinds a top-level focus. It works without a
UI and requires no arguments. It appears in command completion and help
in every state, but changes the binding only from an active subfocus.

This change adds a command to the existing focus module. It changes no
module boundaries, domain relationships, or storage formats. Domain
modeling is not needed. Frontend design does not apply: the command
uses the existing terminal status and notification surfaces.

## Approaches

- Add `/focus up` with its own guard and use the existing session
  binding path. This gives users a safe way to return to a parent.
- Restrict `/focus drop` to subfoci. This breaks its documented use
  for unbinding a top-level focus, so keep `/focus drop` unchanged.
- Select the parent from the catalog. This can change the captured
  goals and tool policy or fail after retirement. Use the captured
  parent instead.

## Command behavior

If `active.subfocus` is absent, show `focus: no active subfocus` as
an info notice. Do not append a binding entry or change `active`,
`last`, the footer, the title, or tool policy. This includes an off
session with a previous subfocus and a session with a top-level focus.

If `active.subfocus` exists, bind the captured `active.focus` with
`subfocus: null`. Set both `active` and `last` to that parent path.
A resumed session sees the parent. Other sessions do not change.
The command applies to catalog and session-only subfoci. It preserves
catalog entries, KB, state files, and any session-only definitions.

Use the human command's normal idle wait. The existing `appendLocal`
path in `extensions/index.ts` keeps a compatible project lock and
clears an exact lock on the subfocus that the user leaves.
`appendAndReconcile` updates the footer and title from the persisted
binding. These surfaces already show the parent name with a subfocus
active. Refresh them without changing their format. Show
`focus: returned to <name> (<id>)` as an info notice only on success.
On a persistence or reconciliation error, use the existing warning
and show the state that actually persisted. Do not steer the agent.

The `tool_call` hook and `resolvePathToolPolicy` apply the captured
parent's declarations against current host tools after the switch.
The child restriction no longer applies. The command does not
activate tools, apply loadouts, or change focus tool-policy rules.

## Verification

Use the registered command in `tests/focus-extension.test.mjs`.
Exercise a child with a stricter tool declaration, a stale parent,
preserved files, and a peer session. Test the footer, title, next
prompt, tool calls, and resume. Test no-op behavior both off and at a
top-level focus. Cover session-only records and append error handling.
Keep the `/focus drop` tests and inspect the README and `/focus help`.

## Visual explanation

```text
/focus up
  active subfocus  -> active and last = captured parent
                    -> refresh status, use parent tool policy
  no subfocus      -> info notice, no binding write

Neither path changes the catalog, KB, or state files.
```

## Planning review

### Initial pass

- Scope: this design and the [implementation plan](../plans/2026-12-13-issue-21-add-an-explicit-command-to-remove-the-active-sub-plan.md), including both inline sketches.
- Reviewer: `reviewer`, `openai-codex/gpt-6-sol`, high thinking.
- Base: `05b38b7be35c70fe97829d482e4a5a7b49201272`.
- Reviewed design body SHA-256:
  `737eb1a237e43f2e1cb897f18502fdbc0d9bc5756e79fb65ec52a282d565a2db`.
- Final design body SHA-256 (only line breaks before this record changed):
  `f140c029ffbc90c64e8c96dadd4988b2a1af1b926c6c20f2ee21eb20d4555c21`.
- Reviewed plan body SHA-256:
  `2d6af601c3339e9a9527beed4d29de384890e7ab08307a5fd9ad731522773ef1`.
- Survey: the command reuses `appendLocal` and `appendAndReconcile`.
  `tool_call` reads the active snapshot. The catalog store stays separate.
- Findings and dispositions: none. The plan covers binding, policy,
  status, data preservation, and no-op behavior.
- Limits: the reviewer used the supplied issue discussion. The 66
  existing focused tests passed. The reviewer did not run the proposed
  tests or inspect a rendered UI.
- Confirmation: not needed. Outcome: `ready`.