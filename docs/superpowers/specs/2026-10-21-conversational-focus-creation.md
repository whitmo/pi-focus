# Conversational focus creation

`/focus new` and the chooser's Create action start an agent conversation,
not a sequence of name/goals/scope/constraints editors. A supplied name or
query is a hint, not a required form value. The agent reads relevant project
context, uses `ask_user_question` for consequential missing decisions when
available (plain chat otherwise), and takes “just start” as permission to
proceed with explicit assumptions. It avoids questions already answered.

The result is a bound focus in the existing catalog and a substantive initial
Markdown page in its `kb/`. The focus descriptor carries concise searchable
metadata; the page carries background, goals, boundaries, decisions, sources,
open questions, and useful next actions, omitting empty headings. No new
catalog format, implicit tool activation, or automatic wiki expansion.

Creation happens through one model-callable tool using existing catalog and KB
storage; neither a canceled conversation nor an absent agent capability may
silently create an empty focus. Existing `use`, `edit`, `kb`, and headless focus
management remain available.
