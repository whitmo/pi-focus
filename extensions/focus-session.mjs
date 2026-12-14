import { stringify } from "yaml";

export const FOCUS_BINDING_CUSTOM_TYPE = "pi-focus:binding";

const MAX_ID_LENGTH = 200;
const MAX_FIELD_LENGTH = 2_000;
const MAX_ACTIVATION_FIELD_LENGTH = 500;
const MAX_PATH_LIST_ITEMS = 128;
const MAX_ACTIVATION_LIST_ITEMS = 8;
const MAX_TOOL_ITEMS = 128;
const MAX_TOOL_NAME_LENGTH = 200;
const MAX_PATH_YAML_BYTES = 24_000;
const MAX_PRIVATE_YAML_BYTES = 32_000;
const MAX_PRIVATE_RECORDS = 32;

export function restoreFocusBinding(entries) {
  if (!Array.isArray(entries)) return null;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry?.customType !== FOCUS_BINDING_CUSTOM_TYPE) continue;
    try {
      return deepFreeze({ entryId: id(entry.id), binding: normalizeBinding(entry.data) });
    } catch {
      return null;
    }
  }
  return null;
}

export function focusBindingIds(binding) {
  try {
    const normalized = normalizeBinding(binding);
    return normalized.active === null
      ? null
      : { focusId: normalized.active.focus.id, subfocusId: normalized.active.subfocus?.id ?? null };
  } catch {
    return null;
  }
}

export function createLocalFocusBinding(input) {
  if (!isRecord(input)) invalidBinding();
  return normalizeBinding({
    version: 1,
    agentSessionId: input.agentSessionId,
    capturedAt: input.capturedAt,
    source: "local",
    active: input.active,
    last: input.last,
    sessionFoci: input.sessionFoci,
    hardLock: input.hardLock,
  });
}

export function createForkedFocusBinding(sessionId, sourceEntry) {
  if (!isRecord(sourceEntry)) invalidBinding();
  const source = normalizeBinding(sourceEntry.binding);
  return normalizeBinding({
    version: 1,
    agentSessionId: sessionId,
    capturedAt: source.capturedAt,
    source: "fork",
    active: source.active,
    last: source.last,
    sessionFoci: source.sessionFoci,
    hardLock: source.hardLock,
    forkedFrom: { sessionId: source.agentSessionId, entryId: sourceEntry.entryId },
  });
}

export function normalizeFocusPathSnapshot(value) {
  if (!isRecord(value)) invalidPath();
  const focus = normalizeContainer(value.focus, "focus");
  const subfocus = value.subfocus === null ? null : normalizeContainer(value.subfocus, "subfocus");
  if (subfocus !== null && (subfocus.parentId !== focus.id ||
    (subfocus.session && subfocus.id === focus.id))) invalidPath();

  const snapshot = { focus, subfocus };
  if (Buffer.byteLength(stringify(snapshot), "utf8") > MAX_PATH_YAML_BYTES) {
    throw new Error("focus: focus path is too large");
  }
  return deepFreeze(snapshot);
}

function normalizeBinding(value) {
  if (!isRecord(value) || value.version !== 1) invalidBinding();
  if (value.source !== "local" && value.source !== "fork") invalidBinding();
  const forkedFrom = value.forkedFrom === undefined ? undefined : normalizeForkedFrom(value.forkedFrom);
  if ((value.source === "local") !== (forkedFrom === undefined)) invalidBinding();

  const sessionFoci = normalizePrivateRecords(value.sessionFoci);
  const active = nullablePath(value.active);
  const last = nullablePath(value.last);
  for (const path of [active, last]) {
    const privateRecord = path?.subfocus?.session ? path.subfocus : path?.focus?.session ? path.focus : null;
    if (!privateRecord) continue;
    const source = sessionFoci.find((record) => record.id === privateRecord.id && record.kind === privateRecord.kind);
    if (!source || (privateRecord.kind === "subfocus" &&
      (path.focus.id !== source.projectParent.focus.id || path.focus.createdAt !== source.projectParent.focus.createdAt))) invalidBinding();
  }
  return deepFreeze({
    version: 1,
    agentSessionId: id(value.agentSessionId),
    capturedAt: requiredField(value.capturedAt),
    source: value.source,
    active,
    last,
    sessionFoci,
    hardLock: normalizeLock(value.hardLock),
    ...(forkedFrom === undefined ? {} : { forkedFrom }),
  });
}

function normalizeForkedFrom(value) {
  if (!isRecord(value)) invalidBinding();
  return deepFreeze({ sessionId: id(value.sessionId), entryId: id(value.entryId) });
}

function nullablePath(value) {
  return value === null ? null : normalizeFocusPathSnapshot(value);
}

function normalizeContainer(value, expectedKind) {
  if (!isRecord(value) || value.kind !== expectedKind) invalidPath();
  const parentId = expectedKind === "focus"
    ? value.parentId === null ? null : invalidPath()
    : id(value.parentId);
  const container = {
    kind: expectedKind,
    id: id(value.id),
    parentId,
    name: requiredField(value.name),
    createdAt: requiredField(value.createdAt),
    updatedAt: requiredField(value.updatedAt),
    revision: positiveInteger(value.revision),
    goals: field(value.goals),
    scope: field(value.scope),
    constraints: field(value.constraints),
    planningDocs: list(value.planningDocs),
    refs: list(value.refs),
    notes: list(value.notes),
  };
  if (value.activation !== undefined) container.activation = normalizeActivation(value.activation);
  if (value.session === true) container.session = true;
  return deepFreeze(container);
}

function normalizePrivateRecords(value) {
  if (value === undefined) return Object.freeze([]);
  if (!Array.isArray(value) || value.length > MAX_PRIVATE_RECORDS ||
    !value.every((_, index) => index in value)) invalidBinding();
  const records = value.map((record) => {
    if (!isRecord(record) || record.session !== true) invalidBinding();
    const normalized = normalizeContainer(record, record.kind);
    if (record.kind !== "focus" && record.kind !== "subfocus") invalidBinding();
    const projectParent = record.projectParent === undefined ? undefined : normalizeFocusPathSnapshot(record.projectParent);
    if (record.kind === "subfocus" && (!projectParent || projectParent.subfocus ||
      projectParent.focus.session || projectParent.focus.id !== record.parentId)) invalidBinding();
    if (record.kind === "focus" && projectParent) invalidBinding();
    return deepFreeze({ ...normalized, ...(projectParent ? { projectParent } : {}) });
  });
  if (new Set(records.map((record) => record.id)).size !== records.length ||
    Buffer.byteLength(stringify(records), "utf8") > MAX_PRIVATE_YAML_BYTES) {
    throw new Error("focus: private session records are invalid or too large");
  }
  return deepFreeze(records);
}

function normalizeLock(value) {
  if (value === undefined || value === null) return null;
  if (!isRecord(value) || !["project", "exact"].includes(value.kind)) invalidBinding();
  const focusId = id(value.focusId);
  if (value.kind === "project") return deepFreeze({ kind: "project", focusId });
  return deepFreeze({ kind: "exact", focusId, subfocusId: id(value.subfocusId) });
}

export function canAgentSelect(binding, target) {
  const lock = normalizeBinding(binding).hardLock;
  if (!lock) return true;
  if (!target || target.focus?.id !== lock.focusId || target.focus?.session) return false;
  return lock.kind === "project" || (target.subfocus?.id === lock.subfocusId &&
    Boolean(target.subfocus?.session) === Boolean(normalizeBinding(binding).active?.subfocus?.session));
}

export function setHumanFocusLock(binding, scope) {
  const normalized = normalizeBinding(binding);
  const hardLock = normalizeLock(scope);
  if (hardLock && (!normalized.active || normalized.active.focus.session ||
    normalized.active.focus.id !== hardLock.focusId ||
    (hardLock.kind === "exact" && normalized.active.subfocus?.id !== hardLock.subfocusId))) {
    throw new Error("focus: lock must target the active project path");
  }
  return createLocalFocusBinding({ ...normalized, hardLock });
}

function normalizeActivation(value) {
  if (!isRecord(value)) invalidPath();
  const activation = {};
  if (value.tools !== undefined) activation.tools = list(value.tools, MAX_TOOL_ITEMS, MAX_TOOL_NAME_LENGTH);
  if (value.loadoutPreset !== undefined) activation.loadoutPreset = boundedString(value.loadoutPreset, MAX_ACTIVATION_FIELD_LENGTH);
  for (const key of ["monitors", "scripts", "agents"]) {
    if (value[key] !== undefined) activation[key] = list(value[key], MAX_ACTIVATION_LIST_ITEMS, MAX_ACTIVATION_FIELD_LENGTH);
  }
  return deepFreeze(activation);
}

function list(value, maxItems = MAX_PATH_LIST_ITEMS, maxLength = MAX_FIELD_LENGTH) {
  if (!Array.isArray(value) || value.length > maxItems) invalidPath();
  return Object.freeze(value.map((item) => boundedString(item, maxLength)));
}

function field(value) {
  return boundedString(value, MAX_FIELD_LENGTH);
}

function requiredField(value) {
  const normalized = field(value);
  if (normalized.length === 0) invalidBinding();
  return normalized;
}

function id(value) {
  if (
    typeof value !== "string"
    || value.length > MAX_ID_LENGTH
    || !/^[a-z0-9][a-z0-9-]*$/.test(value)
  ) {
    invalidPath();
  }
  return value;
}

function positiveInteger(value) {
  if (!Number.isInteger(value) || value < 1) invalidPath();
  return value;
}

function boundedString(value, maxLength) {
  if (typeof value !== "string" || [...value].length > maxLength) invalidPath();
  return value;
}

function deepFreeze(value) {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function invalidBinding() {
  throw new Error("focus: invalid focus binding");
}

function invalidPath() {
  throw new Error("focus: invalid focus path");
}
