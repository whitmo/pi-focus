---
name: infer-focus
description: Use only when the user runs /skill:infer-focus to get a suggested focus for the current work. Suggests an existing focus or /focus on; never binds or creates one.
disable-model-invocation: true
---

# Infer a focus

Suggest which existing focus fits the current work. The user confirms the
choice. You only read and suggest.

## Read first

1. The current focus context in the system prompt, if any. If a focus is
   already bound and fits, say so and stop.
2. The focus catalog: each `.agents/focus/foci/<id>/focus.md` (name,
   goals, scope, constraints in its frontmatter) and, when useful, its
   `kb/overview.md`. Skip foci that have `retired.yaml` instead.
3. The conversation so far and the user's request.
4. Local project context that shows the current work: recent files, branch
   name, open plans or specs. Read only what you need.

## Decide

- **One defensible match:** name the focus and its ID. Give the evidence
  (paths, goals, or words that match). Tell the user to run
  `/focus use <id>`.
- **Several possible matches:** list each with its ID and evidence. Ask the
  user to choose one by running `/focus use <id>`. Do not pick for them.
- **A previous focus in this session:** suggest `/focus on` only when the
  session's saved focus binding shows a previous focus, for example a
  `/focus off` or `/focus drop` result earlier in this session. Conversation
  text alone is not proof. If you cannot see that history, do not guess.
- **No defensible match:** say so and stop. You may mention `/focus new`.

A match is defensible only when you can cite concrete evidence. State weak
or partial matches as uncertain, not as fact.

## Do not

- Call `focus_create` or any other focus-writing tool.
- Run `/focus` commands or change the binding yourself.
- Write, move, or delete files.
- Run at session start or without the user's request.
