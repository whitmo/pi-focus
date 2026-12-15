import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { getKeybindings } from "@earendil-works/pi-tui";

import { createFocus, createSubfocus, retireFocus, updateFocus, updateSubfocus } from "../extensions/focus-core.mjs";
import { findFocusPath } from "../extensions/focus-core.mjs";
import { FOCUS_BINDING_CUSTOM_TYPE, createLocalFocusBinding, restoreFocusBinding } from "../extensions/focus-session.mjs";
import { ensureContainerDirectories, loadFocusCatalog, readKnowledgeEntry, updateFocusCatalog } from "../extensions/focus-store.mjs";

const require = createRequire(import.meta.url);
const { createJiti } = require("jiti");
const jiti = createJiti(import.meta.url, { moduleCache: false });
const extension = await jiti.import("../extensions/index.ts");

const NOW = "2026-09-02T00:00:00.000Z";

function createCatalog() {
  const cwd = mkdtempSync(join(tmpdir(), "focus-extension-"));
  const alpha = updateFocusCatalog(cwd, (catalog) => createFocus(catalog, {
    name: "Alpha",
    goals: "Alpha goal",
    activation: { tools: ["read"] },
  }, NOW));
  const alphaChild = updateFocusCatalog(cwd, (catalog) => createSubfocus(catalog, alpha.focus.id, {
    name: "Alpha child",
    goals: "Alpha child goal",
  }, NOW));
  const beta = updateFocusCatalog(cwd, (catalog) => createFocus(catalog, {
    name: "Beta",
    goals: "Beta goal",
    activation: { tools: ["bash"] },
  }, NOW));
  return { cwd, alpha, alphaChild, beta };
}

function createHarness(cwd, sessionId, options = {}) {
  const events = new Map();
  const bus = new Map();
  const commands = new Map();
  const tools = new Map();
  const notices = [];
  const userMessages = [];
  const status = new Map();
  const uiChanges = [];
  let selectCalls = 0;
  let customCalls = 0;
  let setActiveToolsCalls = 0;
  let waitForIdleCalls = 0;
  let idle = options.isIdle ?? true;
  let activeTools = [...(options.activeTools ?? ["read", "bash", "write"])];
  let throwAfterAppend = false;
  let throwBeforeAppend = false;
  let throwBindingAppend = false;
  let throwBindingAfterAppend = false;
  let failCompensation = false;
  let bindingAppends = 0;
  let throwNotify = false;
  const timeline = [];
  const sessionManager = {
    sessionId,
    branch: options.branch ?? [],
    getSessionId() { return this.sessionId; },
    getBranch() { return [...this.branch]; },
    getLeafId() { return this.branch.at(-1)?.id ?? null; },
  };
  const pi = {
    on(name, handler) { events.set(name, handler); },
    events: { on(name, handler) { bus.set(name, handler); return () => bus.delete(name); } },
    registerCommand(name, command) { commands.set(name, command); },
    registerTool(tool) { tools.set(tool.name, tool); },
    sendUserMessage(message, options) { userMessages.push({ message, options }); },
    appendEntry(customType, data) {
      timeline.push({ kind: "append", customType, data });
      if (customType === FOCUS_BINDING_CUSTOM_TYPE) bindingAppends += 1;
      if (throwBeforeAppend || (throwBindingAppend && customType === FOCUS_BINDING_CUSTOM_TYPE) || (failCompensation && bindingAppends === 3)) throw new Error("persistence failed before append");
      sessionManager.branch.push({
        type: "custom",
        id: `entry-${sessionManager.branch.length + 1}`,
        parentId: sessionManager.getLeafId(),
        customType,
        data,
      });
      if (throwAfterAppend || (throwBindingAfterAppend && customType === FOCUS_BINDING_CUSTOM_TYPE)) throw new Error("persistence failed after leaf advance");
    },
    getActiveTools() { return [...activeTools]; },
    getAllTools() { return [...new Set(["read", "bash", "write", ...(options.registeredFocusTools ? [...tools.keys()] : [])])].map((name) => ({ name })); },
    getCommands() {
      return (options.commands ?? []).map((name) => ({ name, source: "extension" }));
    },
    setActiveTools() { setActiveToolsCalls += 1; throw new Error("focus must only guard tools"); },
  };
  if (options.omitSendUserMessage) delete pi.sendUserMessage;

  const ctx = {
    cwd,
    hasUI: options.hasUI ?? false,
    mode: "mode" in options ? options.mode : (options.hasUI ? "tui" : undefined),
    sessionManager,
    isIdle() { return idle; },
    async waitForIdle() {
      waitForIdleCalls += 1;
      await options.waitForIdle?.();
      idle = true;
    },
    ui: {
      async select(title, choices) {
        selectCalls += 1;
        return options.select?.(title, choices) ?? undefined;
      },
      async input(title, placeholder) { return options.input?.(title, placeholder); },
      async editor(title, initial) { return options.editor?.(title, initial); },
      async custom(factory) { customCalls += 1; return options.custom?.(factory); },
      notify(message, level) { timeline.push({ kind: "notify", message }); if (throwNotify) throw new Error("notify failed"); notices.push({ message, level }); },
      setStatus(key, value) { uiChanges.push({ key, value }); status.set(key, value); },
      setTitle(value) { uiChanges.push({ key: "title", value }); },
      theme: { fg(_color, text) { return text; } },
    },
    parentPrompt: "Parent is focused on Alpha",
    environment: { PI_FOCUS_BINDING: "parent-owned-alpha" },
  };
  extension.default(pi);
  return {
    bus,
    commands,
    ctx,
    events,
    tools,
    notices,
    pi,
    status,
    uiChanges,
    sessionManager,
    userMessages,
    timeline,
    set throwBeforeAppend(value) { throwBeforeAppend = value; },
    set throwBindingAppend(value) { throwBindingAppend = value; },
    set throwBindingAfterAppend(value) { throwBindingAfterAppend = value; },
    set failCompensation(value) { failCompensation = value; bindingAppends = 1; },
    set throwNotify(value) { throwNotify = value; },
    get selectCalls() { return selectCalls; },
    get customCalls() { return customCalls; },
    get setActiveToolsCalls() { return setActiveToolsCalls; },
    get waitForIdleCalls() { return waitForIdleCalls; },
    set activeTools(value) { activeTools = [...value]; },
    set throwAfterAppend(value) { throwAfterAppend = value; },
  };
}

async function start(harness, reason = "startup") {
  await harness.events.get("session_start")({ reason }, harness.ctx);
}

async function use(harness, id) {
  await harness.commands.get("focus").handler(`use ${id}`, harness.ctx);
}

function bindChild(harness, focus) {
  let acknowledgement;
  harness.bus.get("pi-focus:bind-child")?.({
    ...focus,
    acknowledge(result) { acknowledgement = result; },
  });
  return acknowledgement;
}

function focusFiles(cwd, relative = "") {
  const root = join(cwd, ".agents", "focus");
  return Object.fromEntries(readdirSync(join(root, relative), { withFileTypes: true }).flatMap((entry) => {
    const path = join(relative, entry.name);
    return entry.isDirectory()
      ? Object.entries(focusFiles(cwd, path))
      : [[path, readFileSync(join(root, path))]];
  }));
}

function seedFocusData(cwd) {
  for (const subfocusId of [null, "alpha-child"]) {
    const paths = ensureContainerDirectories(cwd, "alpha", subfocusId);
    writeFileSync(join(paths.kb, "overview.md"), "# Keep these notes\n");
    writeFileSync(join(paths.state, "legacy.json"), '{"user":"do not convert or remove"}\n');
  }
}

function contextText(harness) {
  const beforeAgentStart = harness.events.get("before_agent_start");
  if (beforeAgentStart) {
    return beforeAgentStart({ systemPrompt: "", prompt: "", images: [] }, harness.ctx)?.systemPrompt ?? "";
  }
  const result = harness.events.get("context")({ messages: [] }, harness.ctx);
  return result.messages.at(-1)?.content?.[0]?.text ?? "";
}

function editSessionState(h) {
  return {
    branch: structuredClone(h.sessionManager.getBranch()),
    uiCount: h.uiChanges.length,
    context: contextText(h),
    messageCount: h.userMessages.length,
    setActiveToolsCalls: h.setActiveToolsCalls,
  };
}

for (const { selector, subfocusId, initial, goal } of [
  { selector: "edit", subfocusId: null, initial: "Alpha goal", goal: "New goal" },
  { selector: "edit alpha alpha-child", subfocusId: "alpha-child", initial: "Alpha child goal", goal: "New child goal" },
]) {
  test(`focus edit refreshes an active ${subfocusId ? "subfocus" : "focus"}`, async (t) => {
    const { cwd, alpha } = createCatalog();
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const editorCalls = [];
    const h = createHarness(cwd, "edit-active", {
      hasUI: true,
      select: () => "Goals",
      editor: (field, value) => { editorCalls.push([field, value]); return goal; },
    });
    await start(h);
    if (subfocusId) {
      bindChild(h, { focusId: "alpha", subfocusId });
      updateFocusCatalog(cwd, (catalog) => updateFocus(catalog, "alpha", alpha.focus, { goals: "New parent goal" }));
    } else {
      await use(h, "alpha");
    }
    const before = editSessionState(h);
    assert.match(before.context, new RegExp(initial));

    await h.commands.get("focus").handler(selector, h.ctx);

    assert.deepEqual(editorCalls, [["Goals", initial]]);
    const path = findFocusPath(loadFocusCatalog(cwd), "alpha", subfocusId);
    const saved = path.subfocus ?? path.focus;
    assert.equal(saved.goals, goal);
    assert.equal(saved.revision, 2);
    const branch = h.sessionManager.getBranch();
    assert.equal(branch.length, before.branch.length + 1);
    assert.deepEqual(branch.at(-1).data.active, path);
    assert.match(contextText(h), new RegExp(goal));
    if (subfocusId) assert.match(contextText(h), /New parent goal/);
    assert.equal(h.userMessages.length, before.messageCount);
  });
}

test("focus edit updates a different focus", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const editorCalls = [];
  const h = createHarness(cwd, "edit-other", {
    hasUI: true,
    select: () => "Goals",
    editor: (field, value) => { editorCalls.push([field, value]); return "New beta goal"; },
  });
  await start(h);
  await use(h, "alpha");
  const before = editSessionState(h);
  const beforeAlpha = findFocusPath(loadFocusCatalog(cwd), "alpha", "alpha-child");

  await h.commands.get("focus").handler("edit beta", h.ctx);

  assert.deepEqual(editorCalls, [["Goals", "Beta goal"]]);
  const catalog = loadFocusCatalog(cwd);
  const { focus: beta } = findFocusPath(catalog, "beta");
  assert.equal(beta.goals, "New beta goal");
  assert.equal(beta.revision, 2);
  assert.deepEqual(findFocusPath(catalog, "alpha", "alpha-child"), beforeAlpha);
  assert.deepEqual(editSessionState(h), before);
});

test("focus edit updates the parent without refreshing its active child", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const editorCalls = [];
  const h = createHarness(cwd, "edit-parent", {
    hasUI: true,
    select: () => "Tool declarations",
    editor: (field, value) => { editorCalls.push([field, value]); return "write"; },
  });
  await start(h);
  bindChild(h, { focusId: "alpha", subfocusId: "alpha-child" });
  const before = editSessionState(h);
  const beforeChild = findFocusPath(loadFocusCatalog(cwd), "alpha", "alpha-child").subfocus;
  const call = (toolName) => h.events.get("tool_call")({ toolName }, h.ctx);
  assert.equal(call("read"), undefined);
  assert.equal(call("write")?.block, true);

  await h.commands.get("focus").handler("edit alpha", h.ctx);

  assert.deepEqual(editorCalls, [["Tool declarations", "read"]]);
  const path = findFocusPath(loadFocusCatalog(cwd), "alpha", "alpha-child");
  assert.deepEqual(path.focus.activation.tools, ["write"]);
  assert.equal(path.focus.revision, 2);
  assert.deepEqual(path.subfocus, beforeChild);
  assert.equal(call("read"), undefined);
  assert.equal(call("write")?.block, true);
  assert.deepEqual(editSessionState(h), before);
});

test("focus edit updates a named subfocus while unbound", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "edit-unbound", {
    hasUI: true,
    select: () => "Tool declarations",
    editor: () => "bash, write",
  });
  await start(h);
  const before = editSessionState(h);

  await h.commands.get("focus").handler("edit alpha alpha-child", h.ctx);

  const { focus, subfocus } = findFocusPath(loadFocusCatalog(cwd), "alpha", "alpha-child");
  assert.deepEqual(subfocus.activation?.tools, ["bash", "write"]);
  assert.equal(subfocus.revision, 2);
  assert.equal(focus.revision, 1);
  assert.deepEqual(editSessionState(h), before);
});

for (const concurrent of [true, false]) {
  const id = concurrent ? "beta" : "alpha";
  test(`focus edit ${concurrent ? "rejects a concurrent non-active edit" : "keeps the revision check for an explicit active target"}`, async (t) => {
    const { cwd } = createCatalog();
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const savePeerEdit = () => updateFocusCatalog(cwd, (catalog) => updateFocus(
      catalog, id, findFocusPath(catalog, id).focus, { goals: "Peer goal" },
    ));
    const pickerTitles = [];
    const editorCalls = [];
    const h = createHarness(cwd, "edit-stale", {
      hasUI: true,
      select: (title) => { pickerTitles.push(title); return "Goals"; },
      editor: (field, value) => {
        editorCalls.push([field, value]);
        if (concurrent) savePeerEdit();
        return "My goal";
      },
    });
    await start(h);
    await use(h, "alpha");
    if (!concurrent) savePeerEdit();
    const before = editSessionState(h);

    await h.commands.get("focus").handler(`edit ${id}`, h.ctx);

    const { focus } = findFocusPath(loadFocusCatalog(cwd), id);
    assert.equal(focus.goals, "Peer goal");
    assert.equal(focus.revision, 2);
    assert.equal(h.notices.at(-1)?.level, "warning");
    assert.match(h.notices.at(-1).message, /stale catalog revision/i);
    assert.deepEqual(pickerTitles, [`Edit focus: ${id}`]);
    assert.deepEqual(editorCalls, [["Goals", concurrent ? "Beta goal" : "Alpha goal"]]);
    assert.deepEqual(editSessionState(h), before);
  });
}

test("focus edit rejects invalid catalog input", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const editorCalls = [];
  const h = createHarness(cwd, "edit-invalid", {
    hasUI: true,
    select: () => "Tool declarations",
    editor: (field, value) => { editorCalls.push([field, value]); return "x".repeat(201); },
  });
  await start(h);
  await use(h, "alpha");
  const before = editSessionState(h);
  const beforeCatalog = loadFocusCatalog(cwd);

  await h.commands.get("focus").handler("edit beta", h.ctx);

  assert.deepEqual(editorCalls, [["Tool declarations", "bash"]]);
  assert.equal(h.notices.at(-1)?.level, "warning");
  assert.match(h.notices.at(-1).message, /invalid activation metadata/i);
  assert.deepEqual(loadFocusCatalog(cwd), beforeCatalog);
  assert.deepEqual(editSessionState(h), before);
});

test("focus edit rejects a bad selector or canceled edit", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  let field;
  const editorCalls = [];
  const h = createHarness(cwd, "edit-cancel", {
    hasUI: true,
    select: () => field,
    editor: (...args) => { editorCalls.push(args); return undefined; },
  });
  await start(h);
  await use(h, "alpha");
  const before = editSessionState(h);
  const beforeCatalog = loadFocusCatalog(cwd);
  const selectsBefore = h.selectCalls;
  const edit = (args) => h.commands.get("focus").handler(args, h.ctx);

  for (const args of ["edit missing", "edit beta alpha-child", "edit alpha alpha-child extra"]) {
    const noticeCount = h.notices.length;
    await edit(args);
    assert.equal(h.selectCalls, selectsBefore, args);
    assert.deepEqual(editorCalls, [], args);
    assert.equal(h.notices.length, noticeCount + 1, args);
    assert.equal(h.notices.at(-1)?.level, "warning", args);
  }
  await edit("edit beta");
  assert.equal(h.selectCalls, selectsBefore + 1);
  assert.deepEqual(editorCalls, []);
  field = "Goals";
  await edit("edit beta");
  assert.deepEqual(editorCalls, [["Goals", "Beta goal"]]);
  assert.deepEqual(loadFocusCatalog(cwd), beforeCatalog);
  assert.deepEqual(editSessionState(h), before);
});

test("focus edit does not treat a private record as a catalog match", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  updateFocusCatalog(cwd, (catalog) => createSubfocus(catalog, "alpha", { name: "Session local" }, NOW));
  const h = createHarness(cwd, "edit-private", {
    hasUI: true,
    registeredFocusTools: true,
    activeTools: ["focus_session_create"],
    select: () => "Goals",
    editor: () => "Catalog only",
  });
  await start(h);
  await use(h, "alpha");
  const created = await h.tools.get("focus_session_create").execute("call", {
    name: "Local", parentFocusId: "alpha", reason: "narrow the work",
  }, null, null, h.ctx);
  assert.equal(created.details?.subfocusId, "session-local");
  assert.equal(h.sessionManager.getBranch().at(-1).data.active.subfocus.session, true);
  const before = editSessionState(h);

  await h.commands.get("focus").handler("edit alpha session-local", h.ctx);

  const { subfocus } = findFocusPath(loadFocusCatalog(cwd), "alpha", "session-local");
  assert.equal(subfocus.goals, "Catalog only");
  assert.equal(subfocus.revision, 2);
  assert.deepEqual(editSessionState(h), before);
});

test("human hard lock permits project-local session children and unlocks by command", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "lock", { hasUI: true, registeredFocusTools: true, activeTools: ["read", "focus_session_create", "focus_session_select", "focus_project_select", "focus_session_promote"] });
  await start(h);
  await use(h, "alpha");
  await h.commands.get("focus").handler("lock project", h.ctx);
  assert.equal(restoreFocusBinding(h.sessionManager.getBranch()).binding.hardLock.kind, "project");
  const create = await h.tools.get("focus_session_create").execute("call", { name: "Slice", parentFocusId: "alpha", reason: "narrow the work" }, null, null, h.ctx);
  assert.equal(create.isError, undefined);
  const blocked = await h.tools.get("focus_project_select").execute("call", { focusId: "beta", reason: "switch" }, null, null, h.ctx);
  assert.equal(h.events.get("tool_call")({ toolName: "focus_session_create" }, h.ctx), undefined);
  h.activeTools = ["read"];
  assert.match(h.events.get("tool_call")({ toolName: "focus_session_create" }, h.ctx).reason, /inactive/);
  h.activeTools = ["read", "focus_session_create", "focus_session_select", "focus_project_select", "focus_session_promote"];
  assert.equal(blocked.isError, true);
  await h.commands.get("focus").handler("lock exact", h.ctx);
  assert.equal(restoreFocusBinding(h.sessionManager.getBranch()).binding.hardLock.kind, "exact");
  await h.commands.get("focus").handler("unlock", h.ctx);
  assert.equal(restoreFocusBinding(h.sessionManager.getBranch()).binding.hardLock, null);
});

test("agent operations announce before mutation; headless and failed announcement preserve binding", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "agent", { hasUI: true, registeredFocusTools: true, activeTools: ["focus_project_select", "focus_session_create", "focus_session_select", "focus_session_promote"] });
  await start(h);
  const before = h.timeline.length;
  const selected = await h.tools.get("focus_project_select").execute("call", { focusId: "alpha", reason: "match task" }, null, null, h.ctx);
  assert.equal(selected.isError, undefined);
  assert.equal(h.timeline[before].kind, "notify");
  assert.match(h.timeline[before].message, /match task/);
  assert.equal(h.timeline[before + 1].customType, "pi-focus:announcement");
  assert.equal(h.timeline[before + 2].customType, FOCUS_BINDING_CUSTOM_TYPE);
  h.throwBeforeAppend = true;
  const failed = await h.tools.get("focus_project_select").execute("call", { focusId: "beta", reason: "different task" }, null, null, h.ctx);
  assert.equal(failed.isError, true);
  assert.equal(restoreFocusBinding(h.sessionManager.getBranch()).binding.active.focus.id, "alpha");
  h.throwBeforeAppend = false;
  h.throwBindingAfterAppend = true;
  const late = await h.tools.get("focus_project_select").execute("call", { focusId: "beta", reason: "switch late" }, null, null, h.ctx);
  assert.equal(late.isError, true);
  assert.equal(restoreFocusBinding(h.sessionManager.getBranch()).binding.active.focus.id, "alpha");
  h.throwBindingAfterAppend = false;
  h.throwNotify = true;
  assert.equal((await h.tools.get("focus_project_select").execute("call", { focusId: "beta", reason: "switch" }, null, null, h.ctx)).isError, true);
  assert.equal(restoreFocusBinding(h.sessionManager.getBranch()).binding.active.focus.id, "alpha");
  const headless = createHarness(cwd, "headless");
  await start(headless);
  assert.equal((await headless.tools.get("focus_project_select").execute("call", { focusId: "beta", reason: "switch" }, null, null, headless.ctx)).isError, true);
  assert.equal(restoreFocusBinding(headless.sessionManager.getBranch()).binding.active, null);
});

test("agent selects a project when a resumed session has no binding", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "unbound-resume", { hasUI: true, registeredFocusTools: true, activeTools: ["focus_project_select"] });
  await start(h, "resume");
  assert.equal(h.sessionManager.getBranch().length, 0);
  const selected = await h.tools.get("focus_project_select").execute("call", { focusId: "alpha", reason: "match task" }, null, null, h.ctx);
  assert.equal(selected.isError, undefined);
  assert.equal(h.timeline[0].kind, "notify");
  assert.equal(restoreFocusBinding(h.sessionManager.getBranch()).binding.active.focus.id, "alpha");
});

test("a failed compensation reports the persisted binding, not unchanged state", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "compensation", { hasUI: true, registeredFocusTools: true, activeTools: ["focus_project_select"] });
  await start(h);
  await use(h, "alpha");
  h.failCompensation = true;
  h.throwBindingAfterAppend = true;
  const result = await h.tools.get("focus_project_select").execute("call", { focusId: "beta", reason: "move" }, null, null, h.ctx);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /binding may have changed|binding is beta/i);
  assert.equal(restoreFocusBinding(h.sessionManager.getBranch()).binding.active.focus.id, "beta");
});

test("promotion announces before catalog publication, reuses equivalent records and retains private binding on append failure", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "promote", { hasUI: true, registeredFocusTools: true, activeTools: ["focus_session_create", "focus_session_promote"] });
  await start(h);
  const created = await h.tools.get("focus_session_create").execute("call", { name: "Investigation", scope: "keep", notes: ["fact"], reason: "investigate" }, null, null, h.ctx);
  assert.equal(created.isError, undefined);
  const id = restoreFocusBinding(h.sessionManager.getBranch()).binding.active.focus.id;
  assert.equal(loadFocusCatalog(cwd).foci.some((focus) => focus.id === id), false);
  assert.doesNotMatch(contextText(h), /session-investigation\/kb|session-investigation\/state/);
  assert.match(contextText(h), /Session-only/);
  h.throwBindingAppend = true;
  const failed = await h.tools.get("focus_session_promote").execute("call", { sessionFocusId: id, reason: "reusable" }, null, null, h.ctx);
  assert.equal(failed.isError, true);
  assert.equal(restoreFocusBinding(h.sessionManager.getBranch()).binding.active.focus.id, id);
  assert.equal(loadFocusCatalog(cwd).foci.filter((focus) => focus.name === "Investigation").length, 1);
  h.throwBindingAppend = false;
  const success = await h.tools.get("focus_session_promote").execute("call", { sessionFocusId: id, reason: "retry publication" }, null, null, h.ctx);
  assert.equal(success.isError, undefined);
  assert.equal(loadFocusCatalog(cwd).foci.filter((focus) => focus.name === "Investigation").length, 1);
  assert.equal(restoreFocusBinding(h.sessionManager.getBranch()).binding.active.focus.session, undefined);
});

test("human deletion retains unrelated private session records", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "delete", { hasUI: true, registeredFocusTools: true,
    activeTools: ["focus_session_create", "focus_project_select", "focus_session_select"],
    select: (title, choices) => title === "Delete focus" ? choices[0] : title.startsWith("Delete") ? choices.at(-1) : choices[0] });
  await start(h);
  await h.tools.get("focus_session_create").execute("call", { name: "Private", reason: "investigate" }, null, null, h.ctx);
  const privateId = restoreFocusBinding(h.sessionManager.getBranch()).binding.active.focus.id;
  await use(h, "alpha");
  await h.commands.get("focus").handler("delete", h.ctx);
  assert.equal(restoreFocusBinding(h.sessionManager.getBranch()).binding.sessionFoci[0].id, privateId);
  const result = await h.tools.get("focus_session_select").execute("call", { sessionFocusId: privateId, reason: "return" }, null, null, h.ctx);
  assert.equal(result.isError, undefined);
});

test("child startup binds a catalog focus/subfocus locally before context and guards", async (t) => {
  const { cwd, alpha, alphaChild } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const parent = createHarness(cwd, "parent");
  const a = createHarness(cwd, "child-a");
  const b = createHarness(cwd, "child-b");
  await Promise.all([start(parent), start(a), start(b)]);
  await use(parent, "beta");
  const parentBefore = structuredClone(parent.sessionManager.getBranch());

  assert.deepEqual(bindChild(a, { focusId: alpha.focus.id, subfocusId: alphaChild.subfocus.id }), { ok: true });
  assert.deepEqual(bindChild(b, { focusId: "beta" }), { ok: true });
  assert.deepEqual(parent.sessionManager.getBranch(), parentBefore);

  const stored = restoreFocusBinding(a.sessionManager.getBranch()).binding;
  assert.equal(stored.agentSessionId, "child-a");
  assert.equal(stored.active.focus.id, "alpha");
  assert.equal(stored.active.subfocus.id, "alpha-child");
  assert.equal(Object.isFrozen(stored.active.focus), true);
  assert.match(contextText(a), /Focus: Alpha/);
  assert.match(contextText(a), /Subfocus: Alpha child/);
  assert.match(a.events.get("tool_call")({ toolName: "bash" }, a.ctx).reason, /not declared/);
  assert.equal(a.events.get("tool_call")({ toolName: "read" }, a.ctx), undefined);
  assert.match(contextText(b), /Focus: Beta/);
  assert.equal(a.setActiveToolsCalls, 0);
  assert.equal(b.setActiveToolsCalls, 0);

  updateFocusCatalog(cwd, (catalog) => updateFocus(
    catalog,
    "alpha",
    { createdAt: alpha.focus.createdAt, revision: alpha.focus.revision },
    { goals: "changed after capture" },
    NOW,
  ));
  assert.match(contextText(a), /Alpha goal/);
  assert.doesNotMatch(contextText(a), /changed after capture/);
});

test("child startup acknowledges malformed, missing, retired, conflicting, and persistence failures", async (t) => {
  const { cwd, alpha } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "child");
  await start(h);
  const initialEntries = h.sessionManager.getBranch().length;

  for (const selector of [
    {},
    { focusId: "INVALID!" },
    { focusId: "missing" },
    { focusId: "alpha", subfocusId: "missing" },
  ]) {
    const acknowledgement = bindChild(h, selector);
    assert.equal(acknowledgement.ok, false);
    assert.match(acknowledgement.error, /focus/i);
    assert.equal(h.sessionManager.getBranch().length, initialEntries);
  }

  updateFocusCatalog(cwd, (catalog) => retireFocus(
    catalog,
    alpha.focus.id,
    { createdAt: alpha.focus.createdAt, revision: alpha.focus.revision },
  ));
  const retired = bindChild(h, { focusId: "alpha" });
  assert.equal(retired.ok, false);
  assert.match(retired.error, /focus/i);

  h.throwAfterAppend = true;
  const persistence = bindChild(h, { focusId: "beta" });
  assert.equal(persistence.ok, false);
  assert.match(persistence.error, /persistence/i);
});

test("cold resume restores its snapshot and rejects a conflicting startup selector", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const original = createLocalFocusBinding({
    agentSessionId: "saved-session",
    capturedAt: NOW,
    active: findFocusPath(loadFocusCatalog(cwd), "alpha"),
    last: findFocusPath(loadFocusCatalog(cwd), "alpha"),
  });
  const h = createHarness(cwd, "saved-session", { branch: [{
    id: "saved-entry",
    type: "custom",
    customType: FOCUS_BINDING_CUSTOM_TYPE,
    data: original,
  }] });

  await start(h, "resume");
  assert.match(contextText(h), /Focus: Alpha/);
  assert.equal(h.sessionManager.getBranch().length, 1);
  assert.deepEqual(bindChild(h, { resume: true }), { ok: true });
  assert.equal(h.sessionManager.getBranch().length, 1);
  assert.deepEqual(bindChild(h, { focusId: "alpha" }), { ok: true });
  assert.equal(h.sessionManager.getBranch().length, 1);
  const conflict = bindChild(h, { focusId: "beta" });
  assert.equal(conflict.ok, false);
  assert.match(conflict.error, /conflict/i);
  assert.match(contextText(h), /Focus: Alpha/);
});

test("an active focus follows pi-loadout host selections without inventing a focus guard", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const unguarded = updateFocusCatalog(cwd, (catalog) => createFocus(catalog, {
    name: "Unguarded",
    goals: "Let the session loadout remain authoritative",
  }, NOW));
  const h = createHarness(cwd, "session-loadout", { commands: ["loadout"] });

  await start(h);
  await use(h, unguarded.focus.id);
  assert.match(contextText(h), /Loadout integration: \/loadout available \(live host selection\)/);
  assert.match(contextText(h), /Focus guard: none; current host loadout remains authoritative/);
  assert.equal(h.status.get("focus-capabilities"), undefined);

  h.activeTools = ["read"];
  assert.match(contextText(h), /Host loadout: 1\/3 registered tools active/);
  assert.equal(h.events.get("tool_call")({ toolName: "read" }, h.ctx), undefined);
  assert.equal(h.setActiveToolsCalls, 0);
});

test("a declared focus guard tracks live pi-loadout tool changes", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "session-guarded-loadout", { commands: ["loadout"] });

  await start(h);
  await use(h, "alpha");
  h.activeTools = ["bash"];
  assert.match(contextText(h), /Loadout integration: \/loadout available \(live host selection\)/);
  assert.match(contextText(h), /Focus guard: declared tools are intersected with the current host loadout/);
  assert.match(h.events.get("tool_call")({ toolName: "read" }, h.ctx).reason, /declared but not active/);

  h.activeTools = ["read"];
  assert.equal(h.events.get("tool_call")({ toolName: "read" }, h.ctx), undefined);
  assert.equal(h.setActiveToolsCalls, 0);
});

test("an active focus remains usable when pi-loadout is not registered", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const unguarded = updateFocusCatalog(cwd, (catalog) => createFocus(catalog, {
    name: "Standalone",
  }, NOW));
  const h = createHarness(cwd, "session-standalone");

  await start(h);
  await use(h, unguarded.focus.id);
  assert.match(contextText(h), /Loadout integration: pi-loadout unavailable \(optional\)/);
  assert.match(contextText(h), /Focus guard: none; current host loadout remains authoritative/);
  assert.equal(h.events.get("tool_call")({ toolName: "read" }, h.ctx), undefined);
  assert.equal(h.setActiveToolsCalls, 0);
});

test("extension instances keep context and guards session-local without changing tools", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const a = createHarness(cwd, "session-a");
  const b = createHarness(cwd, "session-b");

  await start(a);
  await start(b);
  await use(a, "alpha");
  await use(b, "beta");

  assert.match(contextText(a), /Focus: Alpha/);
  assert.match(contextText(b), /Focus: Beta/);
  assert.match(a.events.get("tool_call")({ toolName: "bash" }, a.ctx).reason, /not declared/);
  assert.equal(a.events.get("tool_call")({ toolName: "read" }, a.ctx), undefined);
  assert.match(b.events.get("tool_call")({ toolName: "read" }, b.ctx).reason, /not declared/);
  assert.equal(b.events.get("tool_call")({ toolName: "bash" }, b.ctx), undefined);

  await use(a, "beta");
  assert.match(contextText(a), /Focus: Beta/);
  assert.match(contextText(b), /Focus: Beta/);
  assert.equal(a.setActiveToolsCalls, 0);
  assert.equal(b.setActiveToolsCalls, 0);
});

test("fresh startup and /new with UI are silent and unbound", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const reason of ["startup", "new"]) {
    let customCalls = 0;
    const h = createHarness(cwd, `quiet-${reason}`, {
      hasUI: true,
      select() { return "Create a new focus"; },
      custom() { customCalls += 1; return undefined; },
    });
    await start(h, reason);
    assert.equal(h.selectCalls, 0, `${reason} must not open the chooser`);
    assert.equal(customCalls, 0, `${reason} must not open the form`);
    assert.equal(h.userMessages.length, 0);
    assert.equal(contextText(h), "");
    const last = h.sessionManager.getBranch().at(-1);
    assert.equal(last.customType, FOCUS_BINDING_CUSTOM_TYPE);
    assert.equal(restoreFocusBinding(h.sessionManager.getBranch()).binding.active, null);
  }
});

test("resume and reload without a valid binding are silent and unbound", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const branches = {
    empty: [],
    malformed: [{ id: "bad", type: "custom", customType: FOCUS_BINDING_CUSTOM_TYPE, data: { version: 99, junk: true } }],
  };
  for (const reason of ["resume", "reload"]) {
    for (const [label, branch] of Object.entries(branches)) {
      const h = createHarness(cwd, `${reason}-${label}`, {
        hasUI: true,
        branch: structuredClone(branch),
        select() { return "Create a new focus"; },
      });
      await start(h, reason);
      assert.equal(h.selectCalls, 0, `${reason}/${label} must not open a dialog`);
      assert.equal(h.userMessages.length, 0);
      assert.equal(contextText(h), "", `${reason}/${label} stays unbound`);
      assert.equal(restoreFocusBinding(h.sessionManager.getBranch())?.binding.active ?? null, null);
    }
  }
});

test("reload, fresh starts, fork/clone, tree, and shutdown follow the standalone lifecycle", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const catalog = loadFocusCatalog(cwd);
  const alpha = findFocusPath(catalog, "alpha");
  const saved = createLocalFocusBinding({
    agentSessionId: "saved-session",
    capturedAt: NOW,
    active: alpha,
    last: alpha,
  });

  const reload = createHarness(cwd, "saved-session", { branch: [{
    id: "saved-entry", type: "custom", customType: FOCUS_BINDING_CUSTOM_TYPE, data: saved,
  }] });
  await start(reload, "reload");
  assert.match(contextText(reload), /Focus: Alpha/);

  for (const reason of ["startup", "new"]) {
    const fresh = createHarness(cwd, `${reason}-session`, { branch: [{
      id: "historical", type: "custom", customType: FOCUS_BINDING_CUSTOM_TYPE, data: saved,
    }] });
    await start(fresh, reason);
    const restored = restoreFocusBinding(fresh.sessionManager.getBranch());
    assert.equal(restored.binding.active, null, `${reason} must append off`);
    assert.equal(contextText(fresh), "");
  }

  const resume = createHarness(cwd, "resume-session", { branch: [{
    id: "historical", type: "custom", customType: FOCUS_BINDING_CUSTOM_TYPE, data: saved,
  }] });
  await start(resume, "resume");
  assert.equal(restoreFocusBinding(resume.sessionManager.getBranch()).binding.active.focus.id, "alpha");
  assert.equal(resume.sessionManager.getBranch().length, 1);
  assert.match(contextText(resume), /Focus: Alpha/);
  assert.equal(resume.selectCalls, 0, "resume must not open a focus dialog");

  for (const action of ["fork", "clone"]) {
    const child = createHarness(cwd, `${action}-session`, { branch: [{
      id: "source-entry", type: "custom", customType: FOCUS_BINDING_CUSTOM_TYPE, data: saved,
    }] });
    await start(child, "fork");
    const forked = restoreFocusBinding(child.sessionManager.getBranch()).binding;
    assert.equal(forked.source, "fork", `${action} uses the shared fork lifecycle reason`);
    assert.deepEqual(forked.forkedFrom, { sessionId: "saved-session", entryId: "source-entry" });
  }
  const child = createHarness(cwd, "child-session", { branch: [{
    id: "source-entry", type: "custom", customType: FOCUS_BINDING_CUSTOM_TYPE, data: saved,
  }] });
  await start(child, "fork");
  child.sessionManager.branch.push({ id: "tree-leaf", type: "message" });
  const beforeTree = restoreFocusBinding(child.sessionManager.getBranch()).binding;
  await child.events.get("session_tree")({}, child.ctx);
  const treeEntry = child.sessionManager.branch.at(-1);
  assert.equal(treeEntry.parentId, "tree-leaf");
  assert.deepEqual(treeEntry.data, beforeTree);

  const uiChangesBeforeShutdown = child.uiChanges.length;
  await child.events.get("session_shutdown")({}, child.ctx);
  assert.equal(contextText(child), "");
  assert.equal(child.uiChanges.length, uiChangesBeforeShutdown, "shutdown must not mutate UI state or title");

  const nonInteractiveChild = createHarness(cwd, "fresh-child");
  await start(nonInteractiveChild);
  assert.equal(restoreFocusBinding(nonInteractiveChild.sessionManager.getBranch()).binding.active, null);
  assert.equal(nonInteractiveChild.selectCalls, 0);
});

test("catalog mutations rebind only their own session and deletion leaves peer snapshots intact", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const deleteChoices = ["Alpha (alpha)", "Delete “Alpha”"];
  const a = createHarness(cwd, "session-a", {
    hasUI: true,
    editor(title) { return title === "Add focus data" ? "A-only update" : undefined; },
    select(title, choices) {
      return title === "Focus" ? undefined : deleteChoices.shift() ?? choices[0];
    },
  });
  const b = createHarness(cwd, "session-b");
  await start(a);
  await start(b);
  await use(a, "alpha");
  await use(b, "alpha");

  await a.commands.get("focus").handler("expand", a.ctx);
  assert.equal(loadFocusCatalog(cwd).foci.find((focus) => focus.id === "alpha").revision, 2);
  assert.match(contextText(a), /Focus captured revision: 2/);
  assert.match(contextText(b), /Focus captured revision: 1/);

  await a.commands.get("focus").handler("delete", a.ctx);
  assert.equal(loadFocusCatalog(cwd).foci.some((focus) => focus.id === "alpha"), false);
  assert.equal(contextText(a), "");
  assert.match(contextText(b), /Focus: Alpha/);
  assert.match(contextText(b), /Focus captured revision: 1/);
});

for (const subfocusId of [null, "alpha-child"]) {
  const targetKind = subfocusId ? "subfocus" : "focus";
  test(`rename changes only the active ${targetKind} name and revision and refreshes only its caller`, async (t) => {
    const { cwd } = createCatalog();
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    seedFocusData(cwd);
    const caller = createHarness(cwd, "rename-caller");
    const peer = createHarness(cwd, "rename-peer");
    await start(caller);
    await start(peer);
    for (const h of [caller, peer]) {
      assert.deepEqual(bindChild(h, { focusId: "alpha", ...(subfocusId ? { subfocusId } : {}) }), { ok: true });
    }
    const peerBefore = structuredClone(peer.sessionManager.getBranch());
    const peerContext = contextText(peer);
    const catalogBefore = loadFocusCatalog(cwd);
    const filesBefore = focusFiles(cwd);
    const descriptor = subfocusId
      ? join("foci", "alpha", "subfocuses", subfocusId, "subfocus.md")
      : join("foci", "alpha", "focus.md");

    await caller.commands.get("focus").handler("rename Release planning", caller.ctx);

    const after = loadFocusCatalog(cwd);
    const beforeTarget = subfocusId ? catalogBefore.foci[0].subfocuses[0] : catalogBefore.foci[0];
    const afterTarget = subfocusId ? after.foci[0].subfocuses[0] : after.foci[0];
    assert.equal(afterTarget.name, "Release planning");
    assert.equal(afterTarget.revision, beforeTarget.revision + 1);
    assert.deepEqual(afterTarget, {
      ...beforeTarget, name: "Release planning", revision: beforeTarget.revision + 1, updatedAt: afterTarget.updatedAt,
    });
    const expectedCatalog = structuredClone(catalogBefore);
    if (subfocusId) expectedCatalog.foci[0].subfocuses[0] = afterTarget;
    else expectedCatalog.foci[0] = afterTarget;
    assert.deepEqual(after, expectedCatalog);
    const filesAfter = focusFiles(cwd);
    delete filesBefore[descriptor];
    delete filesAfter[descriptor];
    assert.deepEqual(filesAfter, filesBefore, "rename must not move paths or rewrite user data");
    assert.deepEqual(peer.sessionManager.getBranch(), peerBefore);
    assert.equal(contextText(peer), peerContext);
    assert.match(contextText(caller), subfocusId ? /Subfocus: Release planning/ : /Focus: Release planning/);
    const saved = restoreFocusBinding(caller.sessionManager.getBranch()).binding;
    assert.deepEqual(saved.active, findFocusPath(after, "alpha", subfocusId));
    assert.deepEqual(saved.last, saved.active);
    const resumed = createHarness(cwd, "rename-caller", { branch: caller.sessionManager.getBranch() });
    await start(resumed, "resume");
    assert.equal(contextText(resumed), contextText(caller));
    assert.equal(caller.setActiveToolsCalls, 0);
  });

  test(`rename prompts with the active ${targetKind} name and cancel or blank input changes nothing`, async (t) => {
    const { cwd } = createCatalog();
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    let answer;
    const prompts = [];
    const h = createHarness(cwd, "rename-ui", {
      hasUI: true,
      input() { assert.fail("a placeholder is not a prefilled name; use the editor API"); },
      editor(_title, initial) { prompts.push(initial); return answer; },
    });
    await start(h);
    assert.deepEqual(bindChild(h, { focusId: "alpha", ...(subfocusId ? { subfocusId } : {}) }), { ok: true });
    const branch = structuredClone(h.sessionManager.getBranch());
    const files = focusFiles(cwd);
    const originalName = subfocusId ? "Alpha child" : "Alpha";
    for (answer of [undefined, "", "   "]) {
      await h.commands.get("focus").handler("rename", h.ctx);
      assert.equal(prompts.at(-1), originalName);
      assert.deepEqual(h.sessionManager.getBranch(), branch);
      assert.deepEqual(focusFiles(cwd), files);
    }
    answer = "Renamed interactively";
    await h.commands.get("focus").handler("rename", h.ctx);
    assert.deepEqual(prompts, Array(4).fill(originalName));
    const active = restoreFocusBinding(h.sessionManager.getBranch()).binding.active;
    assert.equal((active.subfocus ?? active.focus).name, answer);
  });

  test(`rename rejects a stale captured ${targetKind} revision without overwriting catalog changes`, async (t) => {
    const { cwd } = createCatalog();
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const h = createHarness(cwd, "stale-rename");
    await start(h);
    assert.deepEqual(bindChild(h, { focusId: "alpha", ...(subfocusId ? { subfocusId } : {}) }), { ok: true });
    const branch = structuredClone(h.sessionManager.getBranch());
    const active = restoreFocusBinding(branch).binding.active;
    const target = active.subfocus ?? active.focus;
    const expected = { createdAt: target.createdAt, revision: target.revision };
    updateFocusCatalog(cwd, (catalog) => subfocusId
      ? updateSubfocus(catalog, "alpha", subfocusId, expected, { goals: "Peer edit" }, NOW)
      : updateFocus(catalog, "alpha", expected, { goals: "Peer edit" }, NOW));
    const files = focusFiles(cwd);
    h.notices.length = 0;

    await h.commands.get("focus").handler("rename Must not overwrite", h.ctx);

    assert.match(h.notices.at(-1)?.message ?? "", /stale.*revision/i);
    assert.equal(h.notices.at(-1).level, "warning");
    assert.deepEqual(focusFiles(cwd), files);
    assert.deepEqual(h.sessionManager.getBranch(), branch);
    assert.doesNotMatch(contextText(h), /Peer edit|Must not overwrite/);
  });
}

test("subfocus rename preserves its captured parent context and tool guard after peer edits", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "rename-child-parent");
  await start(h);
  assert.deepEqual(bindChild(h, { focusId: "alpha", subfocusId: "alpha-child" }), { ok: true });
  const original = restoreFocusBinding(h.sessionManager.getBranch()).binding.active;
  updateFocusCatalog(cwd, (catalog) => updateFocus(catalog, "alpha", {
    createdAt: original.focus.createdAt, revision: original.focus.revision,
  }, { goals: "Peer parent goal", activation: { tools: ["bash"] } }, NOW));

  await h.commands.get("focus").handler("rename New child name", h.ctx);

  const active = restoreFocusBinding(h.sessionManager.getBranch()).binding.active;
  assert.deepEqual(active.focus, original.focus);
  assert.equal(active.subfocus.name, "New child name");
  assert.equal(active.subfocus.revision, original.subfocus.revision + 1);
  assert.equal(loadFocusCatalog(cwd).foci[0].goals, "Peer parent goal");
  assert.equal(h.events.get("tool_call")({ toolName: "read" }, h.ctx), undefined);
  assert.equal(h.events.get("tool_call")({ toolName: "bash" }, h.ctx).block, true);
  assert.doesNotMatch(contextText(h), /Peer parent goal/);
  const resumed = createHarness(cwd, "rename-child-parent", { branch: h.sessionManager.getBranch() });
  await start(resumed, "resume");
  assert.equal(contextText(resumed), contextText(h));
});

test("headless rename without a name warns and unbound rename leaves state untouched", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "headless-rename", {
    editor() { assert.fail("headless rename must not open a dialog"); },
  });
  await start(h);
  const files = focusFiles(cwd);
  const unbound = structuredClone(h.sessionManager.getBranch());
  await h.commands.get("focus").handler("rename New name", h.ctx);
  assert.deepEqual(h.sessionManager.getBranch(), unbound);
  assert.deepEqual(focusFiles(cwd), files);
  await use(h, "alpha");
  const bound = structuredClone(h.sessionManager.getBranch());
  h.notices.length = 0;
  await h.commands.get("focus").handler("rename", h.ctx);
  assert.equal(h.notices.at(-1)?.level, "warning");
  assert.deepEqual(h.sessionManager.getBranch(), bound);
  assert.deepEqual(focusFiles(cwd), files);
});

test("up restores the captured parent and preserves child data", async (t) => {
  const { cwd, alpha, alphaChild } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  seedFocusData(cwd);
  updateFocusCatalog(cwd, (catalog) => updateSubfocus(catalog, "alpha", "alpha-child", {
    createdAt: alphaChild.subfocus.createdAt, revision: alphaChild.subfocus.revision,
  }, { activation: { tools: [] } }, NOW));
  const h = createHarness(cwd, "up-child", { isIdle: false });
  const peer = createHarness(cwd, "up-peer");
  for (const session of [h, peer]) {
    await start(session);
    assert.deepEqual(bindChild(session, { focusId: "alpha", subfocusId: "alpha-child" }), { ok: true });
  }
  const original = restoreFocusBinding(h.sessionManager.getBranch()).binding.active;
  const edited = updateFocusCatalog(cwd, (catalog) => updateFocus(catalog, "alpha", {
    createdAt: alpha.focus.createdAt, revision: alpha.focus.revision,
  }, { goals: "New parent goal", activation: { tools: ["bash"] } }, NOW));
  updateFocusCatalog(cwd, (catalog) => retireFocus(catalog, "alpha", {
    createdAt: edited.focus.createdAt, revision: edited.focus.revision,
  }));
  const peerBefore = structuredClone(peer.sessionManager.getBranch());
  const files = focusFiles(cwd);
  const toolCall = (toolName) => h.events.get("tool_call")({ toolName }, h.ctx);
  assert.equal(toolCall("read")?.block, true);
  h.notices.length = 0;
  h.uiChanges.length = 0;

  await h.commands.get("focus").handler("up", h.ctx);

  const saved = restoreFocusBinding(h.sessionManager.getBranch()).binding;
  assert.deepEqual(saved.active, { focus: original.focus, subfocus: null });
  assert.deepEqual(saved.last, saved.active);
  assert.deepEqual(focusFiles(cwd), files);
  assert.deepEqual(peer.sessionManager.getBranch(), peerBefore);
  assert.match(contextText(peer), /Subfocus: Alpha child/);
  assert.equal(h.waitForIdleCalls, 1);
  assert.ok(h.uiChanges.some(({ key, value }) => key === "focus" && value === "focus:Alpha"));
  assert.ok(h.uiChanges.some(({ key, value }) => key === "title" && value === "pi — Alpha"));
  assert.match(contextText(h), /Alpha goal/);
  assert.doesNotMatch(contextText(h), /Subfocus:|New parent goal/);
  assert.equal(toolCall("read"), undefined);
  assert.equal(toolCall("bash")?.block, true);
  h.activeTools = ["bash", "write"];
  assert.match(toolCall("read")?.reason ?? "", /not active/);
  assert.equal(h.setActiveToolsCalls, 0);
  assert.deepEqual(h.userMessages, []);
  assert.deepEqual(h.notices, [{ message: "focus: returned to Alpha (alpha)", level: "info" }]);
  const resumed = createHarness(cwd, "up-child", { branch: h.sessionManager.getBranch() });
  await start(resumed, "resume");
  assert.match(contextText(resumed), /Alpha goal/);
  assert.doesNotMatch(contextText(resumed), /Subfocus:|New parent goal/);
});

test("up without an active subfocus is a no-op", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const state of ["fresh", "parent", "off-after-child"]) {
    await t.test(state, async () => {
      const h = createHarness(cwd, state);
      await start(h);
      const run = (args) => h.commands.get("focus").handler(args, h.ctx);
      if (state === "parent") await use(h, "alpha");
      if (state === "off-after-child") {
        assert.deepEqual(bindChild(h, { focusId: "alpha", subfocusId: "alpha-child" }), { ok: true });
        await run("off");
        assert.equal(restoreFocusBinding(h.sessionManager.getBranch()).binding.last.subfocus.id, "alpha-child");
      }
      const branch = structuredClone(h.sessionManager.getBranch());
      const files = focusFiles(cwd);
      h.notices.length = 0;
      h.uiChanges.length = 0;

      await run("up");

      assert.deepEqual(h.sessionManager.getBranch(), branch);
      assert.deepEqual(focusFiles(cwd), files);
      assert.deepEqual(h.uiChanges, []);
      assert.deepEqual(h.notices, [{ message: "focus: no active subfocus", level: "info" }]);
    });
  }
});

for (const scope of ["project", "exact"]) {
  test(`up preserves a session-only subfocus under the ${scope} lock`, async (t) => {
    const { cwd } = createCatalog();
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const h = createHarness(cwd, `up-lock-${scope}`, {
      hasUI: true, registeredFocusTools: true, activeTools: ["read", "focus_session_create", "focus_session_select"],
    });
    await start(h);
    await use(h, "alpha");
    const run = (args) => h.commands.get("focus").handler(args, h.ctx);
    const binding = () => restoreFocusBinding(h.sessionManager.getBranch()).binding;
    if (scope === "project") await run("lock project");
    const created = await h.tools.get("focus_session_create").execute("call", {
      name: "Slice", parentFocusId: "alpha", reason: "narrow the work",
    }, null, null, h.ctx);
    assert.equal(created.isError, undefined);
    if (scope === "exact") await run("lock exact");
    const before = binding();
    assert.equal(before.hardLock?.kind, scope);

    await run("up");

    const saved = binding();
    assert.deepEqual(saved.active, { focus: before.active.focus, subfocus: null });
    assert.deepEqual(saved.sessionFoci, before.sessionFoci);
    assert.deepEqual(saved.hardLock, scope === "project" ? before.hardLock : null);
    const selected = await h.tools.get("focus_session_select").execute("call", {
      sessionFocusId: before.active.subfocus.id, reason: "return to the slice",
    }, null, null, h.ctx);
    assert.equal(selected.isError, undefined);
    assert.deepEqual(binding().active.subfocus, before.active.subfocus);
  });
}

for (const afterAppend of [false, true]) {
  test(`up reports a failure ${afterAppend ? "after" : "before"} append without claiming success`, async (t) => {
    const { cwd } = createCatalog();
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const h = createHarness(cwd, "up-failed");
    await start(h);
    assert.deepEqual(bindChild(h, { focusId: "alpha", subfocusId: "alpha-child" }), { ok: true });
    const original = restoreFocusBinding(h.sessionManager.getBranch()).binding.active;
    if (afterAppend) h.throwAfterAppend = true;
    else h.throwBeforeAppend = true;
    h.notices.length = 0;

    await h.commands.get("focus").handler("up", h.ctx);

    assert.match(h.notices.at(-1)?.message ?? "", /persistence failed/i);
    assert.equal(h.notices.some(({ level }) => level === "info"), false);
    const saved = restoreFocusBinding(h.sessionManager.getBranch()).binding;
    assert.deepEqual(saved.active, afterAppend ? { focus: original.focus, subfocus: null } : original);
    assert.equal(/Subfocus:/.test(contextText(h)), !afterAppend);
  });
}

test("drop returns a subfocus to its captured parent even after the catalog parent is edited and retired", async (t) => {
  const { cwd, alpha } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  seedFocusData(cwd);
  const h = createHarness(cwd, "drop-child");
  const peer = createHarness(cwd, "drop-peer");
  await start(h);
  await start(peer);
  for (const session of [h, peer]) {
    assert.deepEqual(bindChild(session, { focusId: "alpha", subfocusId: "alpha-child" }), { ok: true });
  }
  const original = restoreFocusBinding(h.sessionManager.getBranch()).binding.active;
  const peerBefore = structuredClone(peer.sessionManager.getBranch());
  const edited = updateFocusCatalog(cwd, (catalog) => updateFocus(catalog, "alpha", {
    createdAt: alpha.focus.createdAt, revision: alpha.focus.revision,
  }, { goals: "New parent goal", activation: { tools: ["bash"] } }, NOW));
  updateFocusCatalog(cwd, (catalog) => retireFocus(catalog, "alpha", {
    createdAt: edited.focus.createdAt, revision: edited.focus.revision,
  }));
  const files = focusFiles(cwd);

  await h.commands.get("focus").handler("drop", h.ctx);

  const saved = restoreFocusBinding(h.sessionManager.getBranch()).binding;
  assert.deepEqual(saved.active, { focus: original.focus, subfocus: null });
  assert.deepEqual(saved.last, saved.active);
  assert.deepEqual(focusFiles(cwd), files, "drop must not edit or delete catalog, KB, or state files");
  assert.deepEqual(peer.sessionManager.getBranch(), peerBefore);
  assert.match(contextText(peer), /Subfocus: Alpha child/);
  assert.match(contextText(h), /Alpha goal/);
  assert.doesNotMatch(contextText(h), /Subfocus:|New parent goal/);
  assert.equal(h.events.get("tool_call")({ toolName: "read" }, h.ctx), undefined);
  const resumed = createHarness(cwd, "drop-child", { branch: h.sessionManager.getBranch() });
  await start(resumed, "resume");
  assert.equal(contextText(resumed), contextText(h));
});

test("drop unbinds a top-level focus non-destructively and resume/on restores its captured last snapshot", async (t) => {
  const { cwd, alpha } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  seedFocusData(cwd);
  const h = createHarness(cwd, "drop-top");
  await start(h);
  await use(h, "alpha");
  const original = restoreFocusBinding(h.sessionManager.getBranch()).binding.active;
  updateFocusCatalog(cwd, (catalog) => updateFocus(catalog, "alpha", {
    createdAt: alpha.focus.createdAt, revision: alpha.focus.revision,
  }, { goals: "Later catalog goal" }, NOW));
  const files = focusFiles(cwd);

  await h.commands.get("focus").handler("drop", h.ctx);

  const saved = restoreFocusBinding(h.sessionManager.getBranch()).binding;
  assert.equal(saved.active, null);
  assert.deepEqual(saved.last, original);
  assert.equal(contextText(h), "");
  assert.equal(h.status.get("focus"), undefined);
  assert.equal(h.events.get("tool_call")({ toolName: "bash" }, h.ctx), undefined);
  assert.deepEqual(focusFiles(cwd), files);
  const resumed = createHarness(cwd, "drop-top", { branch: h.sessionManager.getBranch(), hasUI: true });
  await start(resumed, "resume");
  assert.equal(contextText(resumed), "");
  await resumed.commands.get("focus").handler("on", resumed.ctx);
  assert.deepEqual(resumed.userMessages, []);
  assert.deepEqual(resumed.notices, [{ message: "focus: Alpha", level: "info" }]);
  assert.deepEqual(restoreFocusBinding(resumed.sessionManager.getBranch()).binding.active, original);
  assert.equal(resumed.status.get("focus"), "focus:Alpha");
  assert.deepEqual(resumed.uiChanges.filter(({ key }) => key === "title").at(-1), { key: "title", value: "pi — Alpha" });
  assert.match(contextText(resumed), /## Current Focus/);
  assert.doesNotMatch(contextText(resumed), /Later catalog goal/);
  await resumed.commands.get("focus").handler("on", resumed.ctx);
  assert.equal(resumed.notices.length, 1);
  assert.deepEqual(resumed.userMessages, []);
});

test("drop with no active focus is harmless and retains the previous snapshot", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "drop-unbound");
  await start(h);
  for (const hasLast of [false, true]) {
    if (hasLast) {
      await use(h, "alpha");
      await h.commands.get("focus").handler("off", h.ctx);
    }
    const binding = restoreFocusBinding(h.sessionManager.getBranch()).binding;
    const files = focusFiles(cwd);
    await h.commands.get("focus").handler("drop", h.ctx);
    assert.deepEqual(restoreFocusBinding(h.sessionManager.getBranch()).binding, binding);
    assert.deepEqual(focusFiles(cwd), files);
    assert.equal(contextText(h), "");
  }
});

for (const command of ["rename New name", "drop"]) {
  for (const afterAppend of [false, true]) {
    test(`${command.split(" ")[0]} reconciles persistence failure ${afterAppend ? "after" : "before"} append without claiming success`, async (t) => {
      const { cwd } = createCatalog();
      t.after(() => rmSync(cwd, { recursive: true, force: true }));
      const h = createHarness(cwd, "failed-binding");
      await start(h);
      await use(h, "alpha");
      const branch = structuredClone(h.sessionManager.getBranch());
      if (afterAppend) h.throwAfterAppend = true;
      else h.pi.appendEntry = () => { throw new Error("persistence failed before leaf advance"); };
      h.notices.length = 0;

      await h.commands.get("focus").handler(command, h.ctx);

      assert.match(h.notices.at(-1)?.message ?? "", /persistence failed/i);
      assert.equal(h.notices.some((notice) => notice.level === "info"), false, "failure must not announce success");
      const saved = restoreFocusBinding(h.sessionManager.getBranch()).binding;
      if (!afterAppend) assert.deepEqual(h.sessionManager.getBranch(), branch);
      else if (command === "drop") assert.equal(saved.active, null);
      else assert.equal(saved.active.focus.name, "New name");
      const resumed = createHarness(cwd, "failed-binding", { branch: h.sessionManager.getBranch() });
      await start(resumed, "resume");
      assert.equal(contextText(resumed), contextText(h));
    });
  }
}

test("focus context stays hidden in the system prompt instead of adding transcript messages", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "session-hidden-context", { hasUI: true });

  await start(h);
  await use(h, "alpha");

  assert.deepEqual(h.userMessages, []);
  assert.deepEqual(h.notices, [{ message: "focus: Alpha", level: "info" }]);
  assert.equal(restoreFocusBinding(h.sessionManager.getBranch()).binding.active.focus.id, "alpha");
  assert.equal(h.status.get("focus"), "focus:Alpha");
  assert.deepEqual(h.uiChanges.filter(({ key }) => key === "title").at(-1), { key: "title", value: "pi — Alpha" });
  assert.equal(h.events.has("context"), false);
  assert.match(contextText(h), /## Current Focus/);
  assert.match(contextText(h), /Focus: Alpha/);
  await use(h, "alpha");
  assert.equal(h.notices.length, 1);
  assert.deepEqual(h.userMessages, []);
});

test("argument-bearing focus skill input preserves idle input and rejects in-flight switching", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "session-focus-input");
  const image = { type: "image", data: "aW1hZ2U=", mimeType: "image/png" };
  await start(h);

  const streaming = await h.events.get("input")({
    text: "/skill:focus focus on Beta and review its pull requests",
    images: [image],
    source: "interactive",
    streamingBehavior: "steer",
  }, h.ctx);
  assert.deepEqual(streaming, { action: "handled" });
  assert.equal(contextText(h), "");
  assert.deepEqual(h.notices, [{ message: "focus: retry after the current run finishes", level: "warning" }]);

  const first = await h.events.get("input")({
    text: "/skill:focus focus on Beta and review its pull requests",
    images: [image],
    source: "interactive",
  }, h.ctx);
  assert.deepEqual(first, { action: "transform", text: "review its pull requests", images: [image] });
  assert.match(contextText(h), /Focus: Beta/);
  assert.equal(h.userMessages.length, 0);
  assert.deepEqual(h.notices.at(-1), { message: "focus: Beta", level: "info" });

  const repeated = await h.events.get("input")({
    text: "/skill:focus focus on Beta and review its pull requests",
    source: "interactive",
  }, h.ctx);
  assert.deepEqual(repeated, { action: "transform", text: "review its pull requests", images: undefined });
  assert.equal(h.notices.length, 2, "already-active focus must not announce again");
  assert.equal(h.userMessages.length, 0);
});

/**
 * Answer the new-focus form like a user: record the prefilled screen, then
 * replace each field and submit, or press Escape when `values` is missing.
 */
function answerForm(values, screens = []) {
  return (factory) => new Promise((resolve) => {
    const form = factory({ requestRender() {} }, { fg(_color, text) { return text; } }, getKeybindings(), resolve);
    screens.push(form.render(80).join("\n").replace(/\x1b_[^\x07]*\x07/g, ""));
    if (!values) {
      form.handleInput("\x1b");
      return;
    }
    const fill = (text) => {
      form.handleInput("\x15"); // ctrl+u clears to line start
      for (const ch of text) form.handleInput(ch);
    };
    // The form starts on Name when Name is empty.
    fill(values.name);
    form.handleInput("\t");
    fill(values.description);
    form.handleInput("\r");
  });
}

test("new focus in the TUI opens the form first and sends one labeled skill message", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const screens = [];
  const h = createHarness(cwd, "session-new-focus", {
    hasUI: true,
    custom: answerForm({ name: "Release", description: "Ship 2.0" }, screens),
    input() { throw new Error("creation must not use fixed input dialogs"); },
    editor() { throw new Error("creation must not use fixed editors"); },
  });
  await start(h);
  await h.commands.get("focus").handler("new Ship 2.0", h.ctx);

  assert.equal(h.customCalls, 1);
  assert.match(screens[0], /Description\s+Ship 2\.0/, "hint prefills Description");
  assert.match(screens[0], /^›Name\s*$/m, "Name starts empty and active");
  assert.equal(loadFocusCatalog(cwd).foci.length, 2);
  assert.equal(contextText(h), "");
  assert.equal(h.userMessages.length, 1);
  assert.equal(h.userMessages[0].message, "/skill:creating-focus\nName: Release\nDescription: Ship 2.0");
  assert.equal(h.userMessages[0].options?.expandPromptTemplates, true);
});

test("cancelling the new focus form sends nothing and changes nothing", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "session-new-cancel", { hasUI: true, custom: answerForm(undefined) });
  await start(h);
  await use(h, "alpha");
  const before = h.sessionManager.getBranch().length;
  const messagesBefore = h.userMessages.length;
  await h.commands.get("focus").handler("new", h.ctx);

  assert.equal(h.customCalls, 1);
  assert.equal(h.userMessages.length, messagesBefore, "cancel sends no message");
  assert.equal(loadFocusCatalog(cwd).foci.length, 2);
  assert.equal(h.sessionManager.getBranch().length, before);
  assert.match(contextText(h), /Focus: Alpha/);
});

test("chooser and argument-bearing focus input open the form with the query as description", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const screens = [];
  const h = createHarness(cwd, "session-focus-create", {
    hasUI: true,
    select(_title, choices) { return choices.find((choice) => choice.startsWith("Create new focus")); },
    custom: answerForm({ name: "Initiative", description: "New Initiative" }, screens),
    input() { throw new Error("creation must not use fixed input dialogs"); },
    editor() { throw new Error("creation must not use fixed editors"); },
  });
  await start(h);

  const result = await h.events.get("input")({
    text: "/skill:focus focus on New Initiative",
    source: "interactive",
  }, h.ctx);
  assert.deepEqual(result, { action: "handled" });
  assert.match(screens[0], /Description\s+New Initiative/);
  assert.equal(loadFocusCatalog(cwd).foci.length, 2);
  assert.equal(h.userMessages.length, 1);
  assert.equal(h.userMessages[0].message, "/skill:creating-focus\nName: Initiative\nDescription: New Initiative");
  assert.equal(h.userMessages[0].options?.expandPromptTemplates, true);
});

test("RPC and headless new focus keep the hint dispatch without a form", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const options of [{ hasUI: true, mode: "rpc" }, { hasUI: false }]) {
    const h = createHarness(cwd, `session-new-${options.mode ?? "headless"}`, {
      ...options,
      custom() { throw new Error("form must not open outside the TUI"); },
    });
    await start(h);
    await h.commands.get("focus").handler("new Release planning", h.ctx);
    assert.equal(h.customCalls, 0);
    assert.equal(h.userMessages.length, 1);
    assert.equal(h.userMessages[0].message, "/skill:creating-focus Release planning");
    assert.equal(h.userMessages[0].options?.expandPromptTemplates, true);
  }
});

test("a failed creation dispatch warns and keeps the prior focus", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "session-new-throw", {
    hasUI: true,
    custom: answerForm({ name: "Release", description: "Ship 2.0" }),
  });
  await start(h);
  await use(h, "alpha");
  const before = h.sessionManager.getBranch().length;
  h.pi.sendUserMessage = () => { throw new Error("agent busy"); };
  await h.commands.get("focus").handler("new", h.ctx);

  assert.match(h.notices.at(-1).message, /could not start focus creation: agent busy/);
  assert.equal(h.notices.at(-1).level, "warning");
  assert.equal(loadFocusCatalog(cwd).foci.length, 2);
  assert.equal(h.sessionManager.getBranch().length, before);
  assert.match(contextText(h), /Focus: Alpha/);
});

test("new focus without agent dispatch warns and leaves the catalog untouched", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "session-no-dispatch", { omitSendUserMessage: true });
  await start(h);
  await h.commands.get("focus").handler("new", h.ctx);
  assert.equal(loadFocusCatalog(cwd).foci.length, 2);
  assert.match(h.notices.at(-1).message, /agent-led creation unavailable/i);
});

test("focus_create persists a wiki and binds only the requesting session", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const author = createHarness(cwd, "wiki-author");
  const peer = createHarness(cwd, "wiki-peer");
  await start(author);
  await start(peer);
  await use(author, "alpha");
  await use(peer, "beta");
  const wiki = "# Release planning\n\nPrepare the next release with a reproducible checklist.\n\n## Next actions\n\n- Review open pull requests.\n";

  assert.equal(author.events.get("tool_call")({ toolName: "focus_create" }, author.ctx), undefined);
  assert.equal(author.events.get("tool_call")({ toolName: "ask_user_question" }, author.ctx), undefined);
  assert.match(author.events.get("tool_call")({ toolName: "bash" }, author.ctx).reason, /not declared/);
  const result = await author.tools.get("focus_create").execute("create", {
    name: "Release planning", goals: "Ship the release", scope: "Release workflow",
    constraints: "No production deploys", refs: ["issue-21"], wiki,
  }, undefined, undefined, author.ctx);

  assert.equal(result.isError, undefined);
  assert.match(result.content[0].text, /release-planning/);
  assert.equal(readKnowledgeEntry(cwd, "release-planning", "overview"), wiki);
  const created = loadFocusCatalog(cwd).foci.find((focus) => focus.id === "release-planning");
  assert.equal(created.goals, "Ship the release");
  assert.deepEqual(created.refs, ["issue-21"]);
  assert.match(contextText(author), /Focus: Release planning/);
  assert.match(contextText(peer), /Focus: Beta/);
});

test("focus_create accepts a walkthrough with eleven reference paths", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "walkthrough-author");
  await start(h);
  const refs = Array.from({ length: 11 }, (_, i) => `docs/reference-${i}.md`);
  const constraints = "No irreversible action without a human decision. ".repeat(14);
  const result = await h.tools.get("focus_create").execute("create", {
    name: "Stage-1 bridge walkthrough", refs, constraints, wiki: "# Walkthrough\n",
  }, undefined, undefined, h.ctx);

  assert.equal(result.isError, undefined);
  assert.deepEqual(loadFocusCatalog(cwd).foci.find((focus) => focus.id === "stage-1-bridge-walkthrough")?.refs, refs);
  assert.equal(readKnowledgeEntry(cwd, "stage-1-bridge-walkthrough", "overview"), "# Walkthrough\n");
  assert.match(contextText(h), /Focus: Stage-1 bridge walkthrough/);
});

test("focus_create validates binding before writing a focus or wiki", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "invalid-binding");
  await start(h);
  await use(h, "alpha");
  await assert.rejects(h.tools.get("focus_create").execute("create", {
    name: "Invalid reference", refs: ["x".repeat(2_001)], wiki: "# Should not exist\n",
  }, undefined, undefined, h.ctx), /invalid focus path/);

  assert.equal(loadFocusCatalog(cwd).foci.length, 2);
  assert.match(contextText(h), /Focus: Alpha/);
});

test("focus_create rejects blank names and wiki content before catalog mutation", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "blank-wiki");
  await start(h);
  const tool = h.tools.get("focus_create");
  for (const input of [{ name: "", wiki: "# Hello" }, { name: "Empty wiki", wiki: "  " }]) {
    await assert.rejects(tool.execute("create", input, undefined, undefined, h.ctx), /name|wiki/i);
  }
  assert.equal(loadFocusCatalog(cwd).foci.length, 2);
  assert.equal(contextText(h), "");
});

test("focus input transforms without the legacy sendUserMessage capability", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "session-focus-transform-only", { omitSendUserMessage: true });
  await start(h);

  const result = await h.events.get("input")({
    text: "/skill:focus focus on Beta and inspect tests",
    source: "interactive",
  }, h.ctx);
  assert.deepEqual(result, { action: "transform", text: "inspect tests", images: undefined });
  assert.match(contextText(h), /Focus: Beta/);
});

test("focus selectors use token boundaries and allow short exact names", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  updateFocusCatalog(cwd, (catalog) => createFocus(catalog, { name: "API", goals: "API work" }, NOW));
  updateFocusCatalog(cwd, (catalog) => createFocus(catalog, { name: "QA", goals: "QA work" }, NOW));
  const h = createHarness(cwd, "session-focus-boundaries");
  await start(h);
  await use(h, "alpha");

  const falseMatch = await h.events.get("input")({
    text: "/skill:focus focus on capitalize the heading",
    source: "interactive",
  }, h.ctx);
  assert.deepEqual(falseMatch, { action: "handled" });
  assert.match(contextText(h), /Focus: Alpha/);

  const shortName = await h.events.get("input")({
    text: "/skill:focus focus on QA and inspect tests",
    source: "interactive",
  }, h.ctx);
  assert.deepEqual(shortName, { action: "transform", text: "inspect tests", images: undefined });
  assert.match(contextText(h), /Focus: QA/);

  const taskMentionsFocus = await h.events.get("input")({
    text: "/skill:focus focus on Beta and compare QA",
    source: "interactive",
  }, h.ctx);
  assert.deepEqual(taskMentionsFocus, { action: "transform", text: "compare QA", images: undefined });
  assert.match(contextText(h), /Focus: Beta/);
});

test("related focus queries select a target without forwarding the query as a task", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "session-focus-related", {
    hasUI: true,
    select(title, choices) {
      return title.includes("Bet") ? choices.find((choice) => choice.includes("Beta")) : undefined;
    },
  });
  await start(h);

  const result = await h.events.get("input")({
    text: "/skill:focus focus on Bet",
    source: "interactive",
  }, h.ctx);
  assert.deepEqual(result, { action: "handled" });
  assert.match(contextText(h), /Focus: Beta/);
  assert.equal(h.userMessages.length, 0);
});

test("mutating focus commands wait for an active run to settle", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "session-focus-command-wait", { isIdle: false });
  await start(h);

  await h.commands.get("focus").handler("use beta", h.ctx);
  assert.equal(h.waitForIdleCalls, 1);
  assert.match(contextText(h), /Focus: Beta/);
});

test("bare focus skill invocation still expands normally and extension-injected tasks do not recurse", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "session-focus-pass-through");
  await start(h);

  assert.deepEqual(await h.events.get("input")({ text: "/skill:focus", source: "interactive" }, h.ctx), { action: "continue" });
  assert.deepEqual(await h.events.get("input")({ text: "/skill:focus focus on Beta", source: "extension" }, h.ctx), { action: "continue" });
});

test("focus skill documents one-time acknowledgements and hidden recurring context", () => {
  const skill = readFileSync(new URL("../skills/focus/SKILL.md", import.meta.url), "utf8");
  assert.match(skill, /arguments/i);
  assert.match(skill, /acknowledge.*once/i);
  assert.match(skill, /must not be repeated/i);
});

test("commands use captured last, reconcile append outcomes, and complete catalog IDs", async (t) => {
  const { cwd } = createCatalog();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const h = createHarness(cwd, "session-a");
  await start(h);
  await use(h, "alpha");
  await h.commands.get("focus").handler("off", h.ctx);
  const edited = updateFocusCatalog(cwd, (catalog) => {
    const alpha = catalog.foci.find((focus) => focus.id === "alpha");
    return updateFocus(catalog, "alpha", { createdAt: alpha.createdAt, revision: alpha.revision }, { goals: "new disk value" }, NOW);
  });
  await h.commands.get("focus").handler("on", h.ctx);
  assert.match(contextText(h), /Alpha goal/);
  assert.doesNotMatch(contextText(h), /new disk value/);
  await use(h, "alpha");
  assert.equal(restoreFocusBinding(h.sessionManager.getBranch()).binding.active.focus.revision, edited.focus.revision);
  assert.match(contextText(h), /new disk value/);

  const command = h.commands.get("focus");
  assert.deepEqual(command.getArgumentCompletions("").map((item) => item.value).slice(0, 3), ["new", "edit", "delete"]);
  assert.deepEqual(command.getArgumentCompletions("use ").map((item) => item.value), ["use alpha", "use beta"]);

  h.notices.length = 0;
  h.throwAfterAppend = true;
  await use(h, "beta");
  assert.match(contextText(h), /Focus: Beta/);
  assert.match(h.notices.at(-1).message, /persistence failed/i);
  assert.equal(h.notices.some(({ level }) => level === "info"), false);
  assert.deepEqual(h.userMessages, []);
  assert.equal(restoreFocusBinding(h.sessionManager.getBranch()).binding.active.focus.id, "beta");
  assert.equal(h.setActiveToolsCalls, 0);
});
