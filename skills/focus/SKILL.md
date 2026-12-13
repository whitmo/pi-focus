---
name: focus
description: Use when asked to set, switch, create, report, or return to the active project work focus.
---

# Focus

Focus context is injected into the model's system prompt from this session's
binding. It must not be repeated in the visible conversation every turn.

Argument-bearing `/skill:focus ...` invocations are handled by the pi-focus
extension before skill expansion. The extension selects or creates the focus,
forwards the remaining task once, and acknowledges a changed focus once. If the
requested focus is already active, continue with the task without another focus
announcement.

When this skill is loaded without arguments:

1. State the bound focus and subfocus in one concise sentence.
2. Align the next action with their goals, scope, constraints, planning docs,
   refs, and project-local knowledge paths.
3. Do not restate the focus on later turns unless the focus changes or the user
   explicitly asks for focus status.

Use `/focus use` to capture the latest catalog revision; `/focus on` restores the
captured prior revision. Fresh unbound sessions need no inferred focus.

When a change helps organize work, use `focus_session_create` (optional
`parentFocusId` for a selected project focus), `focus_session_select`, or
`focus_project_select`. Give each tool a nonempty `reason`: the extension
announces old/new focus and why visibly before any change. Session foci are
private to the session, survive resume, and copy independently on fork.
Use `focus_session_promote` with a reason only when the focus has lasting
project value; it reuses equivalent records and publishes a durable catalog
focus. Never edit the catalog directly to switch or promote.

A human-selected focus is guidance. `/focus lock project` prevents agent
changes outside that project but permits its session subfoci;
`/focus lock exact` prevents leaving the selected subfocus. Only the human
can run `/focus unlock`. Headless print/JSON hosts cannot announce
synchronously; agent focus tools fail closed there. If no `Current Focus`
context is available, continue unbound unless the user asks to choose.
