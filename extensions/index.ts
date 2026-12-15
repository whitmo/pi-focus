import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { Type } from "typebox";
import { showFocusForm, type FocusFormUI, type FocusFormValues } from "./focus-form.ts";

type ToolInfo = { name: string };
type CommandInfo = { name: string; source?: string };
type AutocompleteItem = { value: string; label: string };

type FocusPath = {
  focus: { id: string; name: string; createdAt: string; revision: number; activation?: FocusActivation; session?: true };
  subfocus: { id: string; name: string; createdAt: string; revision: number; activation?: FocusActivation; session?: true } | null;
};

type SessionRecord = { id: string; kind: "focus" | "subfocus"; projectParent?: FocusPath };

type FocusBindingV1 = {
  sessionFoci?: SessionRecord[];
  hardLock?: { kind: "project" | "exact"; focusId: string; subfocusId?: string } | null;
  version: 1;
  agentSessionId: string;
  capturedAt: string;
  source: "local" | "fork";
  active: FocusPath | null;
  last: FocusPath | null;
};

type FocusActivation = {
  tools?: string[];
  loadoutPreset?: string;
  monitors?: string[];
  scripts?: string[];
  agents?: string[];
};

type SessionManager = {
  getSessionId: () => string;
  getBranch: () => unknown[];
};

type CommandContext = {
  cwd: string;
  hasUI: boolean;
  /** Pi run mode; the form needs "tui" because RPC custom() returns undefined. */
  mode?: string;
  sessionManager: SessionManager;
  isIdle?: () => boolean;
  waitForIdle?: () => Promise<void>;
  ui: {
    input: (title: string, placeholder?: string) => Promise<string | undefined>;
    editor: (title: string, initial?: string) => Promise<string | undefined>;
    select: (title: string, options: string[]) => Promise<string | undefined>;
    custom: FocusFormUI["custom"];
    notify: (message: string, level?: "info" | "warning" | "error") => void;
    setStatus: (key: string, value: string | undefined) => void;
    setTitle?: (title: string) => void;
    theme: { fg: (color: string, text: string) => string };
  };
};

type FocusCreateInput = {
  name: string;
  goals?: string;
  scope?: string;
  constraints?: string;
  planningDocs?: string[];
  refs?: string[];
  wiki: string;
};

type FocusCommand = {
  description: string;
  getArgumentCompletions: (prefix: string) => AutocompleteItem[] | null;
  handler: (args: string, ctx: CommandContext) => Promise<void>;
};

type ExtensionAPI = {
  on: (event: string, handler: (...args: any[]) => unknown) => void;
  events: { on: (channel: string, handler: (data: unknown) => void) => () => void };
  registerCommand: (name: string, command: FocusCommand) => void;
  registerTool: (tool: {
    name: string;
    label: string;
    description: string;
    parameters: unknown;
    execute: (toolCallId: string, params: any, signal: unknown, onUpdate: unknown, ctx: CommandContext) => Promise<{
      content: { type: "text"; text: string }[];
      details: any;
      isError?: boolean;
    }>;
  }) => void;
  appendEntry: (customType: string, data: unknown) => void;
  sendUserMessage?: (message: string, options?: { deliverAs?: "followUp"; expandPromptTemplates?: boolean }) => void;
  getActiveTools?: () => string[];
  getAllTools?: () => ToolInfo[];
  getCommands?: () => CommandInfo[];
};

// @ts-ignore JavaScript helpers keep the extension testable with node:test.
import {
  addFocusNote,
  createFocus,
  createSubfocus,
  createSessionFocus,
  selectSessionPath,
  promoteSessionFocus,
  findFocusPath,
  findMatchingFoci,
  retireFocus,
  updateFocus,
  updateSubfocus,
} from "./focus-core.mjs";
// @ts-ignore JavaScript helpers keep the extension testable with node:test.
import {
  deleteKnowledgeEntry,
  ensureContainerDirectories,
  focusDirectory,
  listKnowledgeEntries,
  loadFocusCatalog,
  readKnowledgeEntry,
  subfocusDirectory,
  updateFocusCatalog,
  promoteSessionRecord,
  writeKnowledgeEntry,
} from "./focus-store.mjs";
// @ts-ignore JavaScript helpers keep the extension testable with node:test.
import {
  activationCapabilities,
  buildFocusContext,
  resolvePathToolPolicy,
} from "./focus-runtime.mjs";
// @ts-ignore JavaScript helpers keep the extension testable with node:test.
import {
  FOCUS_BINDING_CUSTOM_TYPE,
  createForkedFocusBinding,
  createLocalFocusBinding,
  canAgentSelect,
  setHumanFocusLock,
  focusBindingIds,
  restoreFocusBinding,
} from "./focus-session.mjs";

const CHILD_FOCUS_BIND_CHANNEL = "pi-focus:bind-child";
const SKILL_PARENT = fileURLToPath(new URL("../skills", import.meta.url));
const FOCUS_ANNOUNCEMENT_TYPE = "pi-focus:announcement";
const AGENT_FOCUS_TOOLS = ["focus_session_create", "focus_session_select", "focus_project_select", "focus_session_promote"];
const SUBCOMMANDS = ["new", "edit", "delete", "rename", "drop", "up", "kb", "on", "expand", "narrow", "off", "status", "use", "help", "lock", "unlock"];

export default function focusExtension(pi: ExtensionAPI): void {
  let current: { entryId: string; binding: FocusBindingV1 } | null = null;
  let sessionContext: CommandContext | null = null;
  let sessionCwd = process.cwd();

  const registeredTools = (): string[] => pi.getAllTools?.().map((tool) => tool.name) ?? [];
  const activeTools = (): string[] => pi.getActiveTools?.() ?? [];
  const registeredCommands = (): string[] => pi.getCommands?.()
    .filter((command) => command.source === "extension")
    .map((command) => command.name) ?? [];
  const capabilities = () => activationCapabilities(registeredTools(), activeTools(), registeredCommands());

  const appendAndReconcile = (
    ctx: CommandContext,
    binding: FocusBindingV1,
  ): ReturnType<AppendAndReconcile> => {
    const previousEntryId = current?.entryId;
    try {
      pi.appendEntry(FOCUS_BINDING_CUSTOM_TYPE, binding);
    } catch (error) {
      const message = `focus: binding persistence failed: ${(error as Error).message}`;
      ctx.ui.notify(message, "warning");
      current = restoreFocusBinding(ctx.sessionManager.getBranch());
      updateFocusStatus(ctx, current?.binding.active ?? null);
      return { ok: false, error: message };
    }
    current = restoreFocusBinding(ctx.sessionManager.getBranch());
    updateFocusStatus(ctx, current?.binding.active ?? null);
    if (current && current.entryId !== previousEntryId && JSON.stringify(current.binding) === JSON.stringify(binding)) {
      return { ok: true };
    }
    const message = "focus: binding reconciliation failed; requested binding was not persisted";
    ctx.ui.notify(message, "warning");
    return { ok: false, error: message };
  };

  const appendLocal = (ctx: CommandContext, active: FocusPath | null, last: FocusPath | null = active): ReturnType<AppendAndReconcile> => {
    const previous = current?.binding;
    const lock = previous?.hardLock;
    const compatible = !lock || (active?.focus.id === lock.focusId && !active.focus.session &&
      (lock.kind === "project" || active.subfocus?.id === lock.subfocusId));
    return appendAndReconcile(ctx, createLocalFocusBinding({
      agentSessionId: ctx.sessionManager.getSessionId(),
      capturedAt: new Date().toISOString(),
      active,
      last,
      sessionFoci: previous?.sessionFoci,
      hardLock: compatible ? lock : null,
    }));
  };

  const bindPath = (ctx: CommandContext, path: FocusPath, steer: boolean): boolean => {
    if (sameFocusPath(current?.binding.active ?? null, path)) return false;
    const result = appendLocal(ctx, path);
    const changed = result.ok && sameFocusPath(current?.binding.active ?? null, path);
    if (changed && steer) sendFocusMessage(pi, ctx, `Return to this focus and keep the next answer centered on it:\n\n${path.focus.name}`);
    return changed;
  };

  const bindCatalogFocus = (ctx: CommandContext, focusId: string, subfocusId: string | null = null, steer = true): boolean => {
    try {
      const path = findFocusPath(loadFocusCatalog(sessionCwd), focusId, subfocusId) as FocusPath;
      return bindPath(ctx, path, steer);
    } catch (error) {
      ctx.ui.notify(`focus: unable to bind selected focus: ${(error as Error).message}`, "warning");
      return false;
    }
  };

  pi.events.on(CHILD_FOCUS_BIND_CHANNEL, (data: unknown) => {
    if (!isRecord(data) || typeof data.acknowledge !== "function") return;
    const acknowledge = data.acknowledge as (result: { ok: true } | { ok: false; error: string }) => void;
    try {
      if (!sessionContext) throw new Error("focus: child binding requested before session start");
      if (data.resume === true) {
        if (data.focusId !== undefined || data.subfocusId !== undefined) {
          throw new Error("focus: invalid resume binding request");
        }
        if (!current?.binding.active) throw new Error("focus: resumed child has no active persisted binding");
        acknowledge({ ok: true });
        return;
      }
      if (typeof data.focusId !== "string") throw new Error("focus: invalid focus selector");
      if (data.subfocusId !== undefined && typeof data.subfocusId !== "string") {
        throw new Error("focus: invalid subfocus selector");
      }
      const requested = { focusId: data.focusId, subfocusId: data.subfocusId ?? null };
      const existing = current ? focusBindingIds(current.binding) : null;
      if (existing) {
        if (existing.focusId === requested.focusId && existing.subfocusId === requested.subfocusId) {
          acknowledge({ ok: true });
          return;
        }
        throw new Error("focus: child focus selector conflicts with the resumed session binding");
      }
      const path = findFocusPath(
        loadFocusCatalog(sessionCwd),
        requested.focusId,
        requested.subfocusId,
      ) as FocusPath;
      acknowledge(appendAndReconcile(sessionContext, createLocalFocusBinding({
        agentSessionId: sessionContext.sessionManager.getSessionId(),
        capturedAt: new Date().toISOString(),
        active: path,
        last: path,
      })));
    } catch (error) {
      acknowledge({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  });

  pi.on("session_start", async (event, ctx: CommandContext) => {
    sessionContext = ctx;
    sessionCwd = ctx.cwd;
    if (event.reason === "reload" || event.reason === "resume") {
      current = restoreFocusBinding(ctx.sessionManager.getBranch());
      updateFocusStatus(ctx, current?.binding.active ?? null);
      return;
    }

    if (event.reason === "fork") {
      const source = restoreFocusBinding(ctx.sessionManager.getBranch());
      if (source) {
        appendAndReconcile(ctx, createForkedFocusBinding(ctx.sessionManager.getSessionId(), source));
      } else {
        appendLocal(ctx, null, null);
      }
      return;
    }

    current = null;
    appendLocal(ctx, null, null);
  });

  pi.on("session_tree", (_event, ctx: CommandContext) => {
    if (current) appendAndReconcile(ctx, current.binding);
  });

  pi.on("session_shutdown", (_event, _ctx: CommandContext) => {
    current = null;
    sessionContext = null;
    sessionCwd = process.cwd();
  });

  pi.on("resources_discover", () => ({ skillPaths: [SKILL_PARENT] }));

  pi.on("input", async (event, ctx: CommandContext) => {
    if (event.source === "extension") return { action: "continue" };
    const invocation = event.text.trim().match(/^\/skill:focus(?:\s+([\s\S]+))?$/);
    if (!invocation?.[1]?.trim()) return { action: "continue" };

    if (event.streamingBehavior) {
      ctx.ui.notify("focus: retry after the current run finishes", "warning");
      return { action: "handled" };
    }
    const request = invocation[1].trim().replace(/^focus\s+on\s+/i, "").trim();
    const catalog = loadFocusCatalog(ctx.cwd);
    const leading = catalog.foci
      .map((focus) => ({ focus, length: leadingFocusSelectorLength(request, focus) }))
      .filter(({ length }) => length > 0);
    const longestLeading = Math.max(0, ...leading.map(({ length }) => length));
    const embedded = longestLeading > 0
      ? leading.filter(({ length }) => length === longestLeading).map(({ focus }) => focus)
      : catalog.foci.filter((focus) =>
          [focus.id, focus.name].some((selector) => containsFocusSelector(request, selector))
        );
    const finish = (focus: FocusPath["focus"], changed: boolean, taskOverride?: string) => {
      if (changed) ctx.ui.notify(`focus: ${focus.name}`, "info");
      const task = taskOverride ?? remainingFocusTask(request, focus);
      if (!task && !event.images?.length) return { action: "handled" as const };
      return {
        action: "transform" as const,
        text: task || "Use the attached input under the selected focus.",
        images: event.images,
      };
    };

    if (embedded.length === 1) {
      const focus = embedded[0];
      const changed = bindCatalogFocus(ctx, focus.id, null, false);
      return finish(findFocusPath(loadFocusCatalog(ctx.cwd), focus.id).focus, changed);
    }

    if (embedded.length > 1) {
      if (!ctx.hasUI) {
        ctx.ui.notify("focus: multiple focus names match the request; use /focus use <id>", "warning");
        return { action: "handled" };
      }
      const options = embedded.map((focus) => `${focus.name} (${focus.id})`);
      const selected = await ctx.ui.select("Choose focus", options);
      const focus = embedded[options.indexOf(selected ?? "")];
      if (!focus) return { action: "handled" };
      const changed = bindCatalogFocus(ctx, focus.id, null, false);
      return finish(findFocusPath(loadFocusCatalog(ctx.cwd), focus.id).focus, changed);
    }

    if (!ctx.hasUI) {
      ctx.ui.notify("focus: no matching focus; use /focus use <id> or retry in an interactive host", "warning");
      return { action: "handled" };
    }

    let selectedFocus: FocusPath["focus"] | null = null;
    let changed = false;
    await handleChooser(ctx, pi, (commandCtx, focusId, subfocusId = null) => {
      const path = findFocusPath(loadFocusCatalog(commandCtx.cwd), focusId, subfocusId) as FocusPath;
      selectedFocus = path.focus;
      changed = bindCatalogFocus(commandCtx, focusId, subfocusId, false);
      return changed;
    }, request, capabilities());
    return selectedFocus ? finish(selectedFocus, changed, "") : { action: "handled" };
  });

  pi.on("before_agent_start", (event, _ctx: CommandContext) => {
    const active = current?.binding.active;
    if (!active) return;
    const text = buildFocusContext(active, focusPaths(sessionCwd, active), capabilities());
    return { systemPrompt: `${event.systemPrompt}\n\n${text}` };
  });

  pi.on("tool_call", (event, _ctx: CommandContext) => {
    // Creation and its user clarification stay available under the previous focus's guard.
    if (event.toolName === "focus_create" || event.toolName === "ask_user_question") return;
    if (AGENT_FOCUS_TOOLS.includes(event.toolName)) {
      if (!registeredTools().includes(event.toolName)) return { block: true, reason: `focus: ${event.toolName} is not registered` };
      if (!activeTools().includes(event.toolName)) return { block: true, reason: `focus: ${event.toolName} is inactive` };
      return;
    }
    const active = current?.binding.active;
    const policy = active ? resolvePathToolPolicy(active, registeredTools(), activeTools()) : null;
    if (!policy || policy.allowed.includes(event.toolName)) return;
    if (!policy.declared.includes(event.toolName)) {
      return { block: true, reason: `focus: ${event.toolName} is not declared by the active focus` };
    }
    if (!registeredTools().includes(event.toolName)) {
      return { block: true, reason: `focus: ${event.toolName} is declared but not registered` };
    }
    return { block: true, reason: `focus: ${event.toolName} is declared but not active` };
  });

  pi.registerTool({
    name: "focus_create",
    label: "Create Focus",
    description: "Create and bind a project focus with its initial Markdown wiki after the user has given enough context",
    parameters: Type.Object({
      name: Type.String(),
      goals: Type.Optional(Type.String()),
      scope: Type.Optional(Type.String()),
      constraints: Type.Optional(Type.String()),
      planningDocs: Type.Optional(Type.Array(Type.String())),
      refs: Type.Optional(Type.Array(Type.String())),
      wiki: Type.String(),
    }),
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      if (typeof params.name !== "string" || !params.name.trim()) throw new Error("focus: name is required");
      if (typeof params.wiki !== "string" || !params.wiki.trim()) throw new Error("focus: wiki content is required");
      const result = updateFocusCatalog(ctx.cwd, (catalog) => {
        const next = createFocus(catalog, params);
        findFocusPath(next.catalog, next.focus.id);
        return next;
      });
      writeKnowledgeEntry(ctx.cwd, result.focus.id, "overview", params.wiki);
      const wikiPath = join(focusDirectory(ctx.cwd, result.focus.id), "kb", "overview.md");
      if (!bindPath(ctx, findFocusPath(result.catalog, result.focus.id), false)) {
        return {
          content: [{ type: "text", text: `focus: created ${result.focus.name} but could not bind it; use /focus use ${result.focus.id}` }],
          details: { focusId: result.focus.id, wikiPath },
          isError: true,
        };
      }
      return {
        content: [{ type: "text", text: `focus: ${result.focus.name} (${result.focus.id}), wiki: ${wikiPath}` }],
        details: { focusId: result.focus.id, wikiPath },
      };
    },
  });

  const agentError = (error: unknown) => ({
    content: [{ type: "text" as const, text: `focus: ${error instanceof Error ? error.message : String(error)}` }],
    details: {}, isError: true,
  });

  const restorePriorBinding = (ctx: CommandContext, before: FocusBindingV1 | undefined): boolean => {
    current = restoreFocusBinding(ctx.sessionManager.getBranch());
    if (JSON.stringify(current?.binding.active) !== JSON.stringify(before?.active) && before) {
      try { pi.appendEntry(FOCUS_BINDING_CUSTOM_TYPE, createLocalFocusBinding(before)); } catch {}
      current = restoreFocusBinding(ctx.sessionManager.getBranch());
    }
    updateFocusStatus(ctx, current?.binding.active ?? null);
    return JSON.stringify(current?.binding.active) === JSON.stringify(before?.active);
  };

  const announceAndBind = (ctx: CommandContext, reason: string, target: FocusPath,
    operation: () => FocusBindingV1 | { binding: FocusBindingV1; publishedId: string }, promotion = false) => {
    if (typeof reason !== "string" || !reason.trim()) throw new Error("reason is required");
    if (ctx.hasUI === false || !["tui", "rpc"].includes(ctx.mode ?? "")) throw new Error("visible synchronous announcement unavailable in this host");
    if (!canAgentSelect(current?.binding ?? createLocalFocusBinding({ agentSessionId: ctx.sessionManager.getSessionId(), capturedAt: new Date().toISOString(), active: null, last: null }), target)) {
      throw new Error("human hard lock prevents this switch");
    }
    const oldBinding = current?.binding;
    const oldPath = oldBinding?.active ?? null;
    const announce = { reason: reason.trim(), old: oldPath ? { focusId: oldPath.focus.id, subfocusId: oldPath.subfocus?.id ?? null } : null,
      next: { focusId: target.focus.id, subfocusId: target.subfocus?.id ?? null }, ...(promotion ? { promotion: true } : {}) };
    ctx.ui.notify(`focus: ${oldPath?.subfocus?.name ?? oldPath?.focus.name ?? "off"} → ${target.subfocus?.name ?? target.focus.name}${promotion ? " (project)" : ""}; ${announce.reason}`, "info");
    pi.appendEntry(FOCUS_ANNOUNCEMENT_TYPE, announce);
    const output = operation();
    const binding = "binding" in output ? output.binding : output;
    const publishedId = "binding" in output ? output.publishedId : null;
    const result = appendAndReconcile(ctx, binding);
    if (!result.ok) {
      const restored = restorePriorBinding(ctx, oldBinding);
      throw new Error(`${publishedId ? `complete record ${publishedId} published; ` : ""}${restored ? "binding unchanged" : "binding may have changed; inspect /focus status and recover with /focus use"}: ${result.error}`);
    }
  };

  const agentTool = (name: string, parameters: unknown, action: (params: any, ctx: CommandContext) => { path: FocusPath; commit: () => FocusBindingV1 }) => {
    pi.registerTool({ name, label: name, description: "Announce and manage session or project focus", parameters,
      async execute(_id, params, _signal, _update, ctx) {
        try {
          if (!registeredTools().includes(name) || !activeTools().includes(name)) throw new Error("focus tool is not registered and active");
          const { path, commit } = action(params, ctx);
          announceAndBind(ctx, params.reason, path, commit);
          return { content: [{ type: "text", text: `focus: ${path.subfocus?.name ?? path.focus.name}` }], details: { focusId: path.focus.id, subfocusId: path.subfocus?.id ?? null } };
        } catch (error) { return agentError(error); }
      },
    });
  };
  const reasonSchema = { reason: Type.String({ minLength: 1 }) };
  agentTool("focus_session_create", Type.Object({ name: Type.String(), parentFocusId: Type.Optional(Type.String()), goals: Type.Optional(Type.String()), scope: Type.Optional(Type.String()), constraints: Type.Optional(Type.String()), notes: Type.Optional(Type.Array(Type.String())), ...reasonSchema }), (params, ctx) => {
    const parent = params.parentFocusId ? findFocusPath(loadFocusCatalog(ctx.cwd), params.parentFocusId) : null;
    const source = current?.binding ?? createLocalFocusBinding({ agentSessionId: ctx.sessionManager.getSessionId(), capturedAt: new Date().toISOString(), active: null, last: null });
    const next = createSessionFocus(source, params, parent);
    return { path: next.path, commit: () => next.binding };
  });
  agentTool("focus_session_select", Type.Object({ sessionFocusId: Type.String(), ...reasonSchema }), (params, ctx) => {
    if (!current) throw new Error("no session binding");
    const path = selectSessionPath(current.binding, params.sessionFocusId);
    return { path, commit: () => createLocalFocusBinding({ ...current!.binding, capturedAt: new Date().toISOString(), active: path, last: path }) };
  });
  agentTool("focus_project_select", Type.Object({ focusId: Type.String(), subfocusId: Type.Optional(Type.String()), ...reasonSchema }), (params, ctx) => {
    const path = findFocusPath(loadFocusCatalog(ctx.cwd), params.focusId, params.subfocusId ?? null);
    const source = current?.binding ?? createLocalFocusBinding({ agentSessionId: ctx.sessionManager.getSessionId(), capturedAt: new Date().toISOString(), active: null, last: null });
    return { path, commit: () => createLocalFocusBinding({ ...source, capturedAt: new Date().toISOString(), active: path, last: path }) };
  });

  pi.registerTool({
    name: "focus_session_promote", label: "Promote Session Focus",
    description: "Announce and publish a session focus as a durable project record",
    parameters: Type.Object({ sessionFocusId: Type.String(), ...reasonSchema }),
    async execute(_id, params, _signal, _update, ctx) {
      try {
        if (!registeredTools().includes("focus_session_promote") || !activeTools().includes("focus_session_promote")) throw new Error("focus tool is not registered and active");
        if (!current) throw new Error("no session binding");
        const record = current.binding.sessionFoci?.find((item) => item.id === params.sessionFocusId);
        if (!record) throw new Error("unknown session focus");
        // Validate the parent and candidate before announcing; the store checks
        // them again while holding its catalog lock after the announcement.
        const candidate = promoteSessionFocus(loadFocusCatalog(ctx.cwd), record, record.projectParent?.focus ?? null);
        const target = record.kind === "subfocus"
          ? findFocusPath(candidate.catalog, candidate.focus.id, candidate.subfocus.id)
          : findFocusPath(candidate.catalog, candidate.focus.id);
        announceAndBind(ctx, params.reason, target, () => {
          const published = promoteSessionRecord(ctx.cwd, record);
          const path = findFocusPath(published.catalog, published.focus.id, published.subfocus?.id ?? null);
          const publishedId = published.subfocus?.id ?? published.focus.id;
          if (path.focus.id !== target.focus.id || path.subfocus?.id !== target.subfocus?.id) {
            throw new Error(`complete record ${publishedId} published but target changed; binding unchanged; retry promotion`);
          }
          return { binding: createLocalFocusBinding({ ...current!.binding, capturedAt: new Date().toISOString(), active: path, last: path }), publishedId };
        }, true);
        return { content: [{ type: "text", text: `focus: promoted ${target.subfocus?.name ?? target.focus.name}` }], details: { focusId: target.focus.id, subfocusId: target.subfocus?.id ?? null } };
      } catch (error) { return agentError(error); }
    },
  });

  pi.registerCommand("focus", {
    description: "Set and steer current work focus — use new | edit | delete | rename | drop | up | kb | on | expand | narrow | off | status",
    getArgumentCompletions(prefix: string): AutocompleteItem[] | null {
      const query = prefix.trimStart();
      if (query.startsWith("use ")) {
        const needle = query.slice(4).toLowerCase();
        try {
          const matches = loadFocusCatalog(sessionCwd).foci
            .filter((focus) => focus.id.startsWith(needle))
            .map((focus) => ({ value: `use ${focus.id}`, label: `use ${focus.id}` }));
          return matches.length ? matches : null;
        } catch {
          return null;
        }
      }
      const matches = SUBCOMMANDS
        .filter((command) => command.startsWith(query))
        .map((command) => ({ value: command, label: command }));
      return matches.length ? matches : null;
    },
    handler: async (args: string, ctx: CommandContext): Promise<void> => {
      const [sub = "", ...rest] = args.trim().split(/\s+/).filter(Boolean);
      if (!["status", "help"].includes(sub) && ctx.isIdle && !ctx.isIdle()) {
        await ctx.waitForIdle?.();
      }
      const requiresUI = !["off", "drop", "up", "rename", "status", "use", "on", "help", "new", "lock", "unlock"].includes(sub);
      if (!ctx.hasUI && requiresUI) {
        ctx.ui.notify("focus: interactive focus management is unavailable in this host", "warning");
        return;
      }
      if (sub === "lock" || sub === "unlock") {
        try {
          const active = current?.binding.active;
          if (sub === "lock" && !active) throw new Error("select a project focus first");
          const scope = sub === "unlock" ? null : rest[0] === "project"
            ? { kind: "project", focusId: active!.focus.id }
            : rest[0] === "exact" && active!.subfocus
              ? { kind: "exact", focusId: active!.focus.id, subfocusId: active!.subfocus.id }
              : (() => { throw new Error("use /focus lock project or /focus lock exact on an active subfocus"); })();
          const result = appendAndReconcile(ctx, setHumanFocusLock(current!.binding, scope));
          if (result.ok) ctx.ui.notify(sub === "unlock" ? "focus: unlocked" : `focus: locked ${rest[0]}`, "info");
        } catch (error) { ctx.ui.notify(`focus: ${(error as Error).message}`, "warning"); }
      } else if (!sub) {
        await handleChooser(ctx, pi, bindCatalogFocus, "", capabilities());
      } else if (sub === "new") {
        const hint = rest.join(" ");
        await handleNew(ctx, pi, { description: hint }, hint);
      } else if (sub === "on" || sub === "use") {
        let changed: boolean;
        if (sub === "on") {
          const last = current?.binding.last;
          if (!last) {
            ctx.ui.notify("focus: no previous focus; run /focus use", "warning");
            return;
          }
          changed = bindPath(ctx, last, false);
        } else {
          changed = await handleUse(ctx, rest.join(" "), bindCatalogFocus);
        }
        const active = current?.binding.active;
        if (changed && active) ctx.ui.notify(`focus: ${active.focus.name}`, "info");
      } else if (sub === "expand") {
        await handleExpand(ctx, bindPath);
      } else if (sub === "narrow") {
        await handleNarrow(ctx, bindPath);
      } else if (sub === "rename") {
        await handleRename(ctx, current?.binding.active ?? null, args.trim().slice(sub.length).trim(), bindPath);
      } else if (sub === "drop") {
        const active = current?.binding.active;
        if (!active) return;
        // Leaving a subfocus restores its captured parent, not a newer catalog revision.
        const parent = active.subfocus ? { ...active, subfocus: null } : null;
        if (appendLocal(ctx, parent, parent ?? active).ok) {
          ctx.ui.notify(parent ? `focus: dropped subfocus; ${parent.focus.name} (${parent.focus.id})` : "focus: dropped focus; /focus on to return", "info");
        }
      } else if (sub === "up") {
        const active = current?.binding.active;
        if (!active?.subfocus) {
          ctx.ui.notify("focus: no active subfocus", "info");
          return;
        }
        if (appendLocal(ctx, { ...active, subfocus: null }).ok) {
          ctx.ui.notify(`focus: returned to ${active.focus.name} (${active.focus.id})`, "info");
        }
      } else if (sub === "off") {
        appendLocal(ctx, null, current?.binding.last ?? current?.binding.active ?? null);
        ctx.ui.notify("focus: off", "info");
      } else if (sub === "status") {
        handleStatus(ctx, current?.binding.active ?? null, capabilities());
      } else if (sub === "edit") {
        await handleEdit(ctx, current?.binding.active ?? null, rest, bindPath);
      } else if (sub === "delete") {
        await handleDelete(ctx, current?.binding.active ?? null, appendAndReconcile);
      } else if (sub === "kb") {
        await handleKnowledgeBase(ctx, current?.binding.active ?? null);
      } else if (sub === "help") {
        ctx.ui.notify(focusHelp(), "info");
      } else {
        await handleChooser(ctx, pi, bindCatalogFocus, [sub, ...rest].join(" "), capabilities());
      }
    },
  });
}

type BindCatalogFocus = (ctx: CommandContext, focusId: string, subfocusId?: string | null, steer?: boolean) => boolean;
type BindPath = (ctx: CommandContext, path: FocusPath, steer: boolean) => boolean;
type AppendAndReconcile = (ctx: CommandContext, binding: FocusBindingV1) => { ok: true } | { ok: false; error: string };

async function handleRename(ctx: CommandContext, active: FocusPath | null, requestedName: string, bindPath: BindPath): Promise<void> {
  if (!active) {
    ctx.ui.notify("focus: no active focus to rename", "warning");
    return;
  }
  const target = active.subfocus ?? active.focus;
  let name = requestedName.trim();
  if (!name) {
    if (!ctx.hasUI) {
      ctx.ui.notify("focus: provide a name with /focus rename <new name> in this host", "warning");
      return;
    }
    // Pi ui.input's second argument is only a placeholder; editor supports a prefilled value.
    name = (await ctx.ui.editor("Rename current focus", target.name))?.trim() ?? "";
  }
  if (!name || name === target.name) return;

  let nameSaved = false;
  try {
    const expected = { createdAt: target.createdAt, revision: target.revision };
    const result = updateFocusCatalog(ctx.cwd, (catalog) => active.subfocus
      ? updateSubfocus(catalog, active.focus.id, active.subfocus.id, expected, { name })
      : updateFocus(catalog, active.focus.id, expected, { name }));
    nameSaved = true;
    const path = findFocusPath(result.catalog, active.focus.id, active.subfocus?.id ?? null) as FocusPath;
    // Renaming a subfocus must not refresh its captured parent's context or guard.
    const renamed = active.subfocus ? { ...path, focus: active.focus } : path;
    if (!bindPath(ctx, renamed, false)) {
      ctx.ui.notify("focus: name saved to catalog, but session binding persistence failed", "warning");
      return;
    }
    ctx.ui.notify(`focus: renamed ${active.subfocus ? "subfocus" : "focus"} to ${name}`, "info");
  } catch (error) {
    ctx.ui.notify(nameSaved
      ? `focus: name saved to catalog, but session binding failed: ${(error as Error).message}`
      : `focus: rename failed: ${(error as Error).message}`, "warning");
  }
}

async function handleChooser(ctx: CommandContext, pi: ExtensionAPI, bindCatalogFocus: BindCatalogFocus, query = "", capabilities?: ReturnType<typeof activationCapabilities>): Promise<void> {
  const catalog = loadFocusCatalog(ctx.cwd);
  const matches = query ? findMatchingFoci(catalog.foci, query) : [];
  const options = query
    ? [
        ...matches.map((focus) => `${focus.id.toLowerCase() === query.toLowerCase() || focus.name.toLowerCase() === query.toLowerCase() ? "Use exact" : "Use related"} focus “${focus.name}” (${focus.id})`),
        `Create new focus “${query}”`,
      ]
    : ["View info on current focus", "Switch to a past/existing focus", "Create a new focus"];
  const selected = await ctx.ui.select(query ? `Focus matches for “${query}”` : "Focus", options);
  if (!selected) return;
  if (!query) {
    if (selected === options[0]) return handleStatus(ctx, restoreFocusBinding(ctx.sessionManager.getBranch())?.binding.active ?? null, capabilities);
    if (selected === options[1]) return handleSwitch(ctx, bindCatalogFocus);
    return handleNew(ctx, pi);
  }
  if (selected.startsWith("Create new focus")) {
    return handleNew(ctx, pi, { description: query }, query);
  }
  const focus = matches[options.indexOf(selected)];
  if (focus) bindCatalogFocus(ctx, focus.id, null, true);
}

async function handleSwitch(ctx: CommandContext, bindCatalogFocus: BindCatalogFocus): Promise<void> {
  const foci = loadFocusCatalog(ctx.cwd).foci;
  if (!foci.length) {
    ctx.ui.notify("focus: no existing foci; run /focus new", "warning");
    return;
  }
  const options = foci.map((focus) => `${focus.name} (${focus.id})`);
  const selected = await ctx.ui.select("Switch focus", options);
  const focus = foci[options.indexOf(selected ?? "")];
  if (focus) bindCatalogFocus(ctx, focus.id, null, true);
}

/**
 * Start agent-led focus creation. In the TUI, the Name/Description form comes
 * first and a cancel sends nothing. Other hosts send the hint as before. This
 * never writes the catalog or binding; only `focus_create` does.
 */
async function handleNew(ctx: CommandContext, pi: ExtensionAPI, initial: Partial<FocusFormValues> = {}, hint = ""): Promise<void> {
  if (!pi.sendUserMessage) {
    ctx.ui.notify("focus: agent-led creation unavailable in this host", "warning");
    return;
  }
  let message: string;
  if (ctx.hasUI && ctx.mode === "tui") {
    const values = await showFocusForm(ctx.ui, initial);
    if (!values) return;
    message = `/skill:creating-focus\nName: ${values.name}\nDescription: ${values.description}`;
  } else {
    message = `/skill:creating-focus${hint.trim() ? ` ${hint.trim()}` : ""}`;
  }
  try {
    sendFocusMessage(pi, ctx, message, true);
  } catch (error) {
    ctx.ui.notify(`focus: could not start focus creation: ${error instanceof Error ? error.message : String(error)}`, "warning");
  }
}

async function handleExpand(ctx: CommandContext, bindPath: BindPath): Promise<void> {
  const active = activePath(ctx);
  if (!active) return;
  const note = await ctx.ui.editor("Add focus data", "Paste notes, docs, tickets, PRs, repos, or constraints");
  if (!note?.trim()) return;
  try {
    const result = updateFocusCatalog(ctx.cwd, (catalog) => addFocusNote(
      catalog,
      active.focus.id,
      expected(active.focus),
      note,
    ));
    bindPath(ctx, findFocusPath(result.catalog, active.focus.id, active.subfocus?.id ?? null), false);
    ctx.ui.notify("focus: added note", "info");
  } catch (error) {
    ctx.ui.notify(`focus: ${(error as Error).message}`, "warning");
  }
}

async function handleNarrow(ctx: CommandContext, bindPath: BindPath): Promise<void> {
  const active = activePath(ctx);
  if (!active) return;
  const name = await ctx.ui.input("Subfocus name", "e.g. PR review");
  if (!name?.trim()) return;
  const goals = await ctx.ui.editor("Subfocus goals", "What is the narrower target?");
  const scope = await ctx.ui.editor("Subfocus scope", "What is in bounds for this slice?");
  const constraints = await ctx.ui.editor("Subfocus constraints", "What should not change?");
  try {
    const result = updateFocusCatalog(ctx.cwd, (catalog) => createSubfocus(
      catalog,
      active.focus.id,
      { name, goals, scope, constraints },
    ));
    ensureContainerDirectories(ctx.cwd, active.focus.id, result.subfocus.id);
    bindPath(ctx, findFocusPath(result.catalog, active.focus.id, result.subfocus.id), true);
  } catch (error) {
    ctx.ui.notify(`focus: ${(error as Error).message}`, "warning");
  }
}

async function handleUse(ctx: CommandContext, idOrName: string, bindCatalogFocus: BindCatalogFocus): Promise<boolean> {
  const query = idOrName.trim().toLowerCase();
  const focus = loadFocusCatalog(ctx.cwd).foci.find((item) => item.id === query || item.name.toLowerCase() === query);
  if (!focus) {
    ctx.ui.notify(`focus: unknown focus ${idOrName || "(empty)"}`, "warning");
    return false;
  }
  return bindCatalogFocus(ctx, focus.id, null, false);
}

async function handleEdit(ctx: CommandContext, active: FocusPath | null, ids: string[], bindPath: BindPath): Promise<void> {
  if (ids.length > 2) {
    ctx.ui.notify("focus: use /focus edit [<focus-id> [<subfocus-id>]]", "warning");
    return;
  }
  const [focusId, subfocusId = null] = ids;
  const activeProject = active && !active.focus.session && !active.subfocus?.session ? active : null;
  let path: FocusPath;
  let refresh = false;
  if (activeProject && (!focusId || (activeProject.focus.id === focusId && (activeProject.subfocus?.id ?? null) === subfocusId))) {
    path = activeProject;
    refresh = true;
  } else if (focusId) {
    try {
      path = findFocusPath(loadFocusCatalog(ctx.cwd), focusId, subfocusId);
    } catch (error) {
      ctx.ui.notify(`focus: ${(error as Error).message}`, "warning");
      return;
    }
  } else {
    ctx.ui.notify("focus: no active project focus to edit", "warning");
    return;
  }
  const fields = ["Goals", "Scope", "Constraints", "Planning docs", "Refs", "Tool declarations", "Loadout preset", "Monitor declarations", "Script declarations", "Agent declarations"];
  const field = await ctx.ui.select(focusId ? `Edit focus: ${ids.join(" ")}` : "Edit focus", fields);
  if (!field) return;
  const { focus, subfocus } = path;
  const target = subfocus ?? focus;
  const key = field === "Planning docs" ? "planningDocs" : field === "Refs" ? "refs" : field.toLowerCase();
  const activationKey = ({
    "Tool declarations": "tools",
    "Loadout preset": "loadoutPreset",
    "Monitor declarations": "monitors",
    "Script declarations": "scripts",
    "Agent declarations": "agents",
  } as Record<string, keyof FocusActivation>)[field];
  const initial = activationKey === "loadoutPreset"
    ? target.activation?.loadoutPreset ?? ""
    : activationKey
      ? (target.activation?.[activationKey] ?? []).join("\n")
      : String((target as Record<string, unknown>)[key] ?? "");
  const value = await ctx.ui.editor(field, initial);
  if (value === undefined) return;
  const input = activationKey
    ? { activation: { [activationKey]: activationKey === "loadoutPreset" ? value : value.split(/[\n,]/) } }
    : { [key]: value };
  try {
    const result = updateFocusCatalog(ctx.cwd, (catalog) => subfocus
      ? updateSubfocus(catalog, focus.id, subfocus.id, expected(target), input)
      : updateFocus(catalog, focus.id, expected(target), input));
    if (refresh) bindPath(ctx, findFocusPath(result.catalog, focus.id, subfocus?.id ?? null), false);
    ctx.ui.notify(`focus: updated ${field.toLowerCase()}`, "info");
  } catch (error) {
    ctx.ui.notify(`focus: ${(error as Error).message}`, "warning");
  }
}

async function handleDelete(ctx: CommandContext, active: FocusPath | null, appendAndReconcile: AppendAndReconcile): Promise<void> {
  const catalog = loadFocusCatalog(ctx.cwd);
  if (!catalog.foci.length) {
    ctx.ui.notify("focus: no foci to delete", "warning");
    return;
  }
  const options = catalog.foci.map((focus) => `${focus.name} (${focus.id})`);
  const selected = await ctx.ui.select("Delete focus", options);
  const focus = catalog.foci[options.indexOf(selected ?? "")];
  if (!focus) return;
  const confirmed = await ctx.ui.select(`Delete “${focus.name}”?`, ["Cancel", `Delete “${focus.name}”`]);
  if (confirmed !== `Delete “${focus.name}”`) return;
  try {
    updateFocusCatalog(ctx.cwd, (current) => retireFocus(current, focus.id, expected(focus)));
  } catch (error) {
    ctx.ui.notify(`focus: ${(error as Error).message}`, "warning");
    return;
  }

  if (active?.focus.id === focus.id) {
    appendAndReconcile(ctx, createLocalFocusBinding({
      agentSessionId: ctx.sessionManager.getSessionId(),
      capturedAt: new Date().toISOString(),
      active: null,
      last: null,
      sessionFoci: restoreFocusBinding(ctx.sessionManager.getBranch())?.binding.sessionFoci,
      hardLock: null,
    }));
  }
  updateFocusStatus(ctx, active?.focus.id === focus.id ? null : active);
  ctx.ui.notify(`focus: deleted ${focus.name}`, "info");
}

async function handleKnowledgeBase(ctx: CommandContext, active: FocusPath | null): Promise<void> {
  if (!active) {
    ctx.ui.notify("focus: no active focus knowledge base", "warning");
    return;
  }
  const focusId = active.focus.id;
  const subfocusId = active.subfocus?.id ?? null;
  const entries = listKnowledgeEntries(ctx.cwd, focusId, subfocusId);
  const selected = await ctx.ui.select("Focus knowledge base", [...entries, "Create new entry"]);
  if (!selected) return;
  if (selected === "Create new entry") {
    const name = await ctx.ui.input("Knowledge entry name", "e.g. plan");
    if (!name?.trim()) return;
    const content = await ctx.ui.editor("Knowledge entry", "");
    if (content === undefined) return;
    writeKnowledgeEntry(ctx.cwd, focusId, name, content, subfocusId);
    ctx.ui.notify("focus: knowledge entry saved", "info");
    return;
  }
  const action = await ctx.ui.select(`Knowledge: ${selected}`, ["Edit entry", "Delete entry"]);
  if (action === "Edit entry") {
    const content = await ctx.ui.editor(`Knowledge: ${selected}`, readKnowledgeEntry(ctx.cwd, focusId, selected, subfocusId));
    if (content === undefined) return;
    writeKnowledgeEntry(ctx.cwd, focusId, selected, content, subfocusId);
    ctx.ui.notify("focus: knowledge entry saved", "info");
    return;
  }
  if (action === "Delete entry") {
    const confirmed = await ctx.ui.select(`Delete “${selected}”?`, ["Cancel", `Delete “${selected}”`]);
    if (confirmed !== `Delete “${selected}”`) return;
    deleteKnowledgeEntry(ctx.cwd, focusId, selected, subfocusId);
    ctx.ui.notify("focus: knowledge entry deleted", "info");
  }
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsFocusSelector(request: string, selector: string): boolean {
  const escaped = escapeRegex(selector.trim());
  if (!escaped) return false;
  return new RegExp(`(^|[^a-z0-9])${escaped}(?=$|[^a-z0-9])`, "i").test(request);
}

function leadingFocusSelectorLength(request: string, focus: FocusPath["focus"]): number {
  return [focus.name, focus.id].reduce((longest, selector) => {
    const match = request.match(new RegExp(`^${escapeRegex(selector)}(?=$|[^a-z0-9])`, "i"));
    return Math.max(longest, match?.[0].length ?? 0);
  }, 0);
}

function remainingFocusTask(request: string, focus: FocusPath["focus"]): string {
  const selectors = [focus.name, focus.id].sort((left, right) => right.length - left.length);
  for (const selector of selectors) {
    const match = request.match(new RegExp(`^${escapeRegex(selector)}(?=$|[^a-z0-9])`, "i"));
    if (!match) continue;
    return request.slice(match[0].length).trim().replace(/^(?:and\b|[:,—-])\s*/i, "");
  }
  return request;
}

function sameFocusPath(left: FocusPath | null, right: FocusPath): boolean {
  return left?.focus.id === right.focus.id
    && left.focus.revision === right.focus.revision
    && left.subfocus?.id === right.subfocus?.id
    && left.subfocus?.revision === right.subfocus?.revision;
}

function activePath(ctx: CommandContext): FocusPath | null {
  return restoreFocusBinding(ctx.sessionManager.getBranch())?.binding.active ?? null;
}

function expected(container: { createdAt: string; revision: number }): { createdAt: string; revision: number } {
  return { createdAt: container.createdAt, revision: container.revision };
}

function updateFocusStatus(ctx: CommandContext, active: FocusPath | null): void {
  if (!active) {
    try { ctx.ui.setStatus("focus", undefined); } catch {}
    try { ctx.ui.setStatus("focus-capabilities", undefined); } catch {}
    try { ctx.ui.setTitle?.("pi"); } catch {}
    return;
  }
  try { ctx.ui.setStatus("focus", ctx.ui.theme.fg("accent", `focus:${active.focus.name}`)); } catch {}
  try { ctx.ui.setStatus("focus-capabilities", undefined); } catch {}
  try { ctx.ui.setTitle?.(`pi — ${active.focus.name}`); } catch {}
}

function handleStatus(ctx: CommandContext, active: FocusPath | null, capabilities?: ReturnType<typeof activationCapabilities>): void {
  if (!active) {
    ctx.ui.notify("focus: off", "info");
    return;
  }
  ctx.ui.notify(buildFocusContext(active, focusPaths(ctx.cwd, active), capabilities), "info");
}

function focusPaths(cwd: string, active: FocusPath): { focus?: Record<string, string>; subfocus?: Record<string, string> } {
  const paths = (container: string) => ({ container, kb: join(container, "kb"), state: join(container, "state") });
  return {
    ...(active.focus.session ? {} : { focus: paths(focusDirectory(cwd, active.focus.id)) }),
    ...(active.subfocus && !active.subfocus.session ? { subfocus: paths(subfocusDirectory(cwd, active.focus.id, active.subfocus.id)) } : {}),
  };
}

function sendFocusMessage(pi: ExtensionAPI, ctx: CommandContext, message: string, expandPromptTemplates = false): void {
  if (!pi.sendUserMessage) return;
  if (ctx.isIdle?.()) {
    pi.sendUserMessage(message, expandPromptTemplates ? { expandPromptTemplates: true } : undefined);
  } else {
    pi.sendUserMessage(message, { deliverAs: "followUp", ...(expandPromptTemplates ? { expandPromptTemplates: true } : {}) });
    ctx.ui.notify("focus: queued return-to-focus follow-up", "info");
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function focusHelp(): string {
  return [
    "focus context is injected automatically; apply loadout presets with /loadout, and invoke runbooks explicitly.",
    "focus KB and state paths are project-local.",
    "focus commands:",
    "  /focus            choose current, existing, or new focus",
    "  /focus <query>    choose a matching focus or create a new focus",
    "  /focus new [hint] start a conversation to create a focus and starter wiki",
    "  /focus on         return the agent to captured last focus",
    "  /focus edit [<focus-id> [<subfocus-id>]] edit catalog context or activation; refresh only the exact active target",
    "  /focus rename [new name] rename active focus/subfocus only; prompts with current name if omitted",
    "  /focus drop       return to captured parent or unbind; keep all data and last focus for /focus on",
    "  /focus up         return to the captured parent; keep all data; no change without an active subfocus",
    "  /focus delete     delete a focus after confirmation",
    "  /focus kb         manage active focus Markdown knowledge",
    "  /focus expand     append notes/refs/docs to active focus",
    "  /focus narrow     create an active subfocus",
    "  /focus use <id>   switch to an existing focus",
    "  /focus lock project  lock agent to this project (session subfoci allowed)",
    "  /focus lock exact    lock agent to the active subfocus",
    "  /focus unlock        release the human hard lock",
    "  /focus off        deactivate focus, keeping last focus",
    "  /focus status     show captured context and guard availability",
  ].join("\n");
}
