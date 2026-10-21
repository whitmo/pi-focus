---
name: creating-focus
description: Use when the user wants to create a new project focus or start a focus wiki through /focus new.
disable-model-invocation: true
---

# Create a focus

The text after this skill is a hint from the user, not a name field. Build a
useful focus and an initial wiki page with the user, not a form to fill out.

1. Read the conversation and relevant local project context. Check existing
   foci before creating a duplicate. Infer the objective, boundaries, useful
   references, and known decisions. Keep uncertain facts visibly uncertain.
2. If a missing decision changes what you would create, use
   `ask_user_question` when available. Ask one meaningful question at a time,
   with 2–4 short choices, descriptions, and a recommended first choice when
   appropriate; the user can type a custom answer. If that tool is not
   available, ask in ordinary chat. Skip questions already answered or safely
   inferred. If the user says “just start,” proceed with stated assumptions.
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
