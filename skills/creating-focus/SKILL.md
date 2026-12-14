---
name: creating-focus
description: Use when the user wants to create a new project focus or start a focus wiki through /focus new.
disable-model-invocation: true
---

# Create a focus

This is the human-requested `/focus new` path: create one durable project
focus and one initial wiki page after a short, fixed questionnaire. For
agent-initiated exploratory work use `focus_session_create` instead, with a
reason; the extension announces the change before binding a private session
focus. A private focus survives resume and forks as an isolated snapshot. Use
`focus_session_promote` with a reason if it later has lasting project value.
A human-selected focus is guidance unless the human explicitly uses
`/focus lock project` or `/focus lock exact`; only `/focus unlock` removes
that lock. The text after this skill has one of two forms:

- `Name:` and `Description:` lines from the `/focus new` form. Both are the
  user's own words. Use the name as given; do not rename it. Treat the
  description as the user's answer to whatever it already covers.
- Free text (RPC or headless hosts). It is a hint from the user, not a name
  field.

1. Read the input, conversation, existing foci, and relevant local project
   context. Infer what is already known; do not duplicate an existing focus.
   Keep the user's words apart from what you infer from context.
2. Prepare these four questions **before asking any**. Omit only questions
   whose answers the user has already given, including in the description:
   - Outcome: What should this focus achieve?
   - Boundary: What work belongs in it, and what is excluded?
   - Completion: What observable result means this focus is done?
   - Constraints: What decisions, dependencies, or restrictions must be
     respected? Include relevant paths or links if the user has them.
   Ask the remaining questions together in **one** `ask_user_question` call
   (up to four tabs). Give each tab 2–4 short, context-specific choices with
   descriptions; include a "Not decided yet" choice where appropriate. The
   tool supplies a custom-answer row. If the tool is unavailable, ask these
   same questions in one concise chat message. If the user says "just start",
   use stated assumptions instead. On cancellation, stop without creating.
   Do not open a separate discovery or design conversation after the answers.
3. Write a concise focus name, goals, scope, constraints, and relevant links.
   Draft a Markdown wiki page that tells the story: why this focus exists,
   what is known, decisions and sources, what remains open, and useful next
   steps. Include only sections with real content; cite repository paths for
   facts learned from files. Do not present guesses as established facts.
4. Call `focus_create` once with the metadata and the complete wiki Markdown.
   Only after it succeeds, tell the user the focus name and KB path and the
   most important open question. If the user cancels or creation fails, leave
   the previous focus intact and report what happened.

The wiki is a living starting point in `.agents/focus/foci/<id>/kb/overview.md`,
not just a restatement of the catalog descriptor. Tool/loadout/runbook metadata
is left unset unless the user has explicitly chosen it.
