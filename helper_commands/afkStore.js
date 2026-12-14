const path = require("path");
const crypto = require("crypto");
const { readJson, writeJson } = require("../utils/jsonStore");

const AFK_FILE = path.join(__dirname, "../data/afk.json");
const AFK_MESSAGES_FILE = path.join(__dirname, "../data/afk-messages.json");
const DEFAULT_REASON = "I'm away right now.";
const updateQueues = new Map();

function normalizeJid(jid) {
  if (typeof jid !== "string") return null;
  const match = jid.trim().match(/^([^@]+)@(s\.whatsapp\.net|lid)$/i);
  if (!match) return null;
  const user = match[1].split(":", 1)[0];
  if (!user) return null;
  return `${user}@${match[2].toLowerCase()}`;
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeStore(value) {
  if (!isRecord(value)) return {};
  const statuses = {};
  for (const [key, record] of Object.entries(value)) {
    const jid = normalizeJid(key);
    const timestamp = Number(record?.timestamp);
    if (!jid || !isRecord(record) || !Number.isFinite(timestamp) || typeof record.reason !== "string") continue;
    const sessionId = typeof record.sessionId === "string" && record.sessionId
      ? record.sessionId
      : `legacy:${jid}:${timestamp}`;
    const status = { jid, reason: record.reason, timestamp };
    if (typeof record.sessionId === "string" && record.sessionId) {
      status.sessionId = sessionId;
      status.privateNotifiedSenders = Array.isArray(record.privateNotifiedSenders)
        ? [...new Set(record.privateNotifiedSenders.map(normalizeJid).filter(Boolean))]
        : [];
      status.groupNotifiedMessages = Array.isArray(record.groupNotifiedMessages)
        ? [...new Set(record.groupNotifiedMessages.filter(id => typeof id === "string" && id))]
        : [];
    } else {
      // Derive a stable legacy session without migrating the record just by
      // reading it. Tracking fields become persistent only if it is notified.
      Object.defineProperties(status, {
        sessionId: { value: sessionId, writable: true, configurable: true },
        privateNotifiedSenders: { value: [], writable: true, configurable: true },
        groupNotifiedMessages: { value: [], writable: true, configurable: true }
      });
    }
    statuses[jid] = status;
  }
  return statuses;
}

async function readStatuses(filePath = AFK_FILE) {
  return normalizeStore(await readJson(filePath, {}));
}

function updateStatuses(filePath, update) {
  const resolvedPath = path.resolve(filePath);
  const previous = updateQueues.get(resolvedPath) || Promise.resolve();
  const current = previous.catch(() => {}).then(async () => {
    const statuses = await readStatuses(resolvedPath);
    const result = await update(statuses);
    await writeJson(resolvedPath, statuses);
    return result;
  });
  updateQueues.set(resolvedPath, current);
  current.then(
    () => { if (updateQueues.get(resolvedPath) === current) updateQueues.delete(resolvedPath); },
    () => { if (updateQueues.get(resolvedPath) === current) updateQueues.delete(resolvedPath); }
  );
  return current;
}

async function getAfkStatus(jid, filePath = AFK_FILE) {
  const normalized = normalizeJid(jid);
  if (!normalized) return null;
  const statuses = await readStatuses(filePath);
  return statuses[normalized] || null;
}

async function setAfkStatus(jid, reason = DEFAULT_REASON, filePath = AFK_FILE, timestamp = Date.now()) {
  const normalized = normalizeJid(jid);
  if (!normalized) throw new TypeError("A valid WhatsApp user JID is required");
  const cleanReason = typeof reason === "string" && reason.trim() ? reason.trim() : DEFAULT_REASON;
  return updateStatuses(filePath, (statuses) => {
    const record = {
      jid: normalized,
      reason: cleanReason,
      timestamp,
      sessionId: crypto.randomUUID(),
      privateNotifiedSenders: [],
      groupNotifiedMessages: []
    };
    statuses[normalized] = record;
    return record;
  });
}

async function clearAfkStatus(jid, filePath = AFK_FILE) {
  const normalized = normalizeJid(jid);
  if (!normalized) return null;
  return updateStatuses(filePath, (statuses) => {
    const record = statuses[normalized] || null;
    delete statuses[normalized];
    return record;
  });
}

async function listAfkStatuses(filePath = AFK_FILE) {
  const statuses = await readStatuses(filePath);
  return Object.values(statuses).sort((a, b) => a.timestamp - b.timestamp);
}

function updateAfkReplyClaim(ownerJid, sessionId, claimKey, field, shouldClaim, filePath = AFK_FILE) {
  const owner = normalizeJid(ownerJid);
  if (!owner || typeof sessionId !== "string" || !sessionId || typeof claimKey !== "string" || !claimKey) {
    return Promise.resolve(false);
  }
  return updateStatuses(filePath, statuses => {
    const status = statuses[owner];
    if (!status || status.sessionId !== sessionId) return false;
    const claims = Array.isArray(status[field]) ? status[field] : [];
    const hasClaim = claims.includes(claimKey);
    if (shouldClaim) {
      if (hasClaim) return false;
      Object.defineProperties(status, {
        sessionId: { value: sessionId, writable: true, configurable: true, enumerable: true },
        privateNotifiedSenders: {
          value: field === "privateNotifiedSenders" ? [...claims, claimKey] : (status.privateNotifiedSenders || []),
          writable: true,
          configurable: true,
          enumerable: true
        },
        groupNotifiedMessages: {
          value: field === "groupNotifiedMessages" ? [...claims, claimKey] : (status.groupNotifiedMessages || []),
          writable: true,
          configurable: true,
          enumerable: true
        }
      });
      return true;
    }
    if (!hasClaim) return false;
    status[field] = claims.filter(value => value !== claimKey);
    return true;
  });
}

function claimPrivateAfkReply(ownerJid, senderJid, sessionId, filePath = AFK_FILE) {
  const sender = normalizeJid(senderJid);
  const owner = normalizeJid(ownerJid);
  if (!sender || !owner || sender === owner) return Promise.resolve(false);
  return updateAfkReplyClaim(owner, sessionId, sender, "privateNotifiedSenders", true, filePath);
}

function claimGroupAfkReply(ownerJid, messageId, sessionId, filePath = AFK_FILE) {
  if (typeof messageId !== "string" || !messageId) return Promise.resolve(false);
  return updateAfkReplyClaim(ownerJid, sessionId, messageId, "groupNotifiedMessages", true, filePath);
}

function releaseAfkReplyClaim(ownerJid, sessionId, claimKey, field, filePath = AFK_FILE) {
  return updateAfkReplyClaim(ownerJid, sessionId, claimKey, field, false, filePath);
}

function normalizeOwnerSettings(value) {
  if (!isRecord(value)) return {};
  const settings = {};
  for (const [key, record] of Object.entries(value)) {
    const jid = normalizeJid(key);
    if (!jid || !isRecord(record)) continue;
    const messages = Array.isArray(record.messages)
      ? record.messages.filter(message => typeof message === "string" && message.trim())
      : [];
    const selected = Number.isInteger(record.selected) && record.selected > 0 && record.selected <= messages.length
      ? record.selected
      : null;
    settings[jid] = { messages, selected };
  }
  return settings;
}

async function readOwnerAfkSettings(filePath = AFK_MESSAGES_FILE) {
  return normalizeOwnerSettings(await readJson(filePath, {}));
}

function updateOwnerAfkSettings(filePath, ownerJid, update) {
  const jid = normalizeJid(ownerJid);
  if (!jid) return Promise.reject(new TypeError("A valid owner WhatsApp JID is required"));
  const resolvedPath = path.resolve(filePath);
  const previous = updateQueues.get(resolvedPath) || Promise.resolve();
  const current = previous.catch(() => {}).then(async () => {
    const settings = await readOwnerAfkSettings(resolvedPath);
    const currentOwner = settings[jid] || { messages: [], selected: null };
    const nextOwner = await update({ messages: [...currentOwner.messages], selected: currentOwner.selected });
    const { result, ...savedOwner } = nextOwner;
    settings[jid] = savedOwner;
    await writeJson(resolvedPath, settings);
    return result === undefined ? savedOwner : result;
  });
  updateQueues.set(resolvedPath, current);
  current.then(
    () => { if (updateQueues.get(resolvedPath) === current) updateQueues.delete(resolvedPath); },
    () => { if (updateQueues.get(resolvedPath) === current) updateQueues.delete(resolvedPath); }
  );
  return current;
}

async function getOwnerAfkSettings(ownerJid, filePath = AFK_MESSAGES_FILE) {
  const jid = normalizeJid(ownerJid);
  if (!jid) return { messages: [], selected: null };
  const settings = await readOwnerAfkSettings(filePath);
  return settings[jid] || { messages: [], selected: null };
}

async function addOwnerAfkMessage(ownerJid, message, filePath = AFK_MESSAGES_FILE) {
  const cleanMessage = typeof message === "string" ? message.trim() : "";
  if (!cleanMessage) return { added: false, reason: "empty" };
  return updateOwnerAfkSettings(filePath, ownerJid, owner => {
    if (owner.messages.some(saved => saved.toLowerCase() === cleanMessage.toLowerCase())) {
      return { ...owner, result: { added: false, reason: "duplicate" } };
    }
    owner.messages.push(cleanMessage);
    return { ...owner, result: { added: true, index: owner.messages.length } };
  });
}

async function selectOwnerAfkMessage(ownerJid, number, filePath = AFK_MESSAGES_FILE) {
  return updateOwnerAfkSettings(filePath, ownerJid, owner => {
    if (!Number.isSafeInteger(number) || number < 1 || number > owner.messages.length) {
      return { ...owner, result: null };
    }
    owner.selected = number;
    return { ...owner, result: { index: number, message: owner.messages[number - 1] } };
  });
}

module.exports = {
  AFK_FILE,
  AFK_MESSAGES_FILE,
  DEFAULT_REASON,
  normalizeJid,
  readStatuses,
  getAfkStatus,
  setAfkStatus,
  clearAfkStatus,
  listAfkStatuses,
  claimPrivateAfkReply,
  claimGroupAfkReply,
  releaseAfkReplyClaim,
  readOwnerAfkSettings,
  getOwnerAfkSettings,
  addOwnerAfkMessage,
  selectOwnerAfkMessage
};
