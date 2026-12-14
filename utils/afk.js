const { isPrimaryOwner } = require("../helper_commands/owners");
const { getContextInfo } = require("./messageUtils");
const {
  DEFAULT_REASON,
  normalizeJid,
  listAfkStatuses,
  claimPrivateAfkReply,
  claimGroupAfkReply,
  releaseAfkReplyClaim
} = require("../helper_commands/afkStore");

function extractText(msg) {
  let message = msg?.message;
  for (let depth = 0; message && depth < 5; depth++) {
    const wrapper = message.ephemeralMessage || message.documentWithCaptionMessage || message.editedMessage ||
      message.viewOnceMessage || message.viewOnceMessageV2 || message.viewOnceMessageV2Extension;
    if (!wrapper?.message) break;
    message = wrapper.message;
  }
  return message?.conversation || message?.extendedTextMessage?.text ||
    message?.imageMessage?.caption || message?.videoMessage?.caption ||
    message?.documentMessage?.caption || null;
}

async function resolveUserJid(sock, jid) {
  const normalized = normalizeJid(jid);
  if (!normalized || !normalized.endsWith("@lid")) return normalized;
  const mapping = sock?.signalRepository?.lidMapping;
  if (typeof mapping?.getPNForLID !== "function") return normalized;
  try {
    return normalizeJid(await mapping.getPNForLID(normalized)) || normalized;
  } catch {
    return normalized;
  }
}

async function getSenderJid(sock, msg) {
  if (msg?.key?.fromMe === true) return resolveUserJid(sock, sock?.user?.id || sock?.user?.lid);
  const remoteJid = msg?.key?.remoteJid;
  const sender = remoteJid?.endsWith("@g.us") ? msg?.key?.participant : (msg?.key?.participant || remoteJid);
  return resolveUserJid(sock, sender);
}

async function isPrimaryOwnerJid(sock, jid, chatJid) {
  const target = await resolveUserJid(sock, jid);
  if (!target) return false;
  try {
    return await isPrimaryOwner(sock, {
      key: { remoteJid: chatJid || target, participant: target, fromMe: false }
    });
  } catch {
    return false;
  }
}

function formatElapsed(timestamp, now = Date.now()) {
  let seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
  const days = Math.floor(seconds / 86400);
  seconds %= 86400;
  const hours = Math.floor(seconds / 3600);
  seconds %= 3600;
  const minutes = Math.floor(seconds / 60);
  seconds %= 60;
  const parts = [];
  if (days) parts.push(`${days}d`);
  if (hours || days) parts.push(`${hours}h`);
  if (minutes || hours || days) parts.push(`${minutes}m`);
  parts.push(`${seconds}s`);
  return parts.join(" ");
}

async function getActiveOwnerStatuses(sock, chatJid, filePath) {
  const statuses = await listAfkStatuses(filePath);
  const byJid = new Map();
  for (const status of statuses) {
    const storedJid = normalizeJid(status.jid);
    if (!storedJid) continue;
    const resolvedJid = await resolveUserJid(sock, storedJid);
    if (!resolvedJid || !await isPrimaryOwnerJid(sock, resolvedJid, chatJid)) continue;
    byJid.set(storedJid, status);
    byJid.set(resolvedJid, status);
  }
  return byJid;
}

async function notifyAfkOwner(sock, msg, senderJid, status, mode, filePath) {
  const ownerJid = await resolveUserJid(sock, status.jid);
  if (!ownerJid || ownerJid === senderJid) return false;
  const storedOwnerJid = normalizeJid(status.jid);
  if (!storedOwnerJid) return false;

  let claimKey;
  let claimField;
  let claimed;
  if (mode === "private") {
    claimKey = normalizeJid(senderJid);
    claimField = "privateNotifiedSenders";
    claimed = await claimPrivateAfkReply(storedOwnerJid, claimKey, status.sessionId, filePath);
  } else {
    const messageId = msg?.key?.id;
    const groupId = msg?.key?.remoteJid;
    const sender = normalizeJid(senderJid);
    claimKey = messageId && groupId && sender
      ? `${groupId}\u0000${sender}\u0000${messageId}`
      : null;
    claimField = "groupNotifiedMessages";
    claimed = await claimGroupAfkReply(storedOwnerJid, claimKey, status.sessionId, filePath);
  }
  if (!claimed) return false;

  try {
    await sock.sendMessage(msg.key.remoteJid, { text: status.reason }, { quoted: msg });
    return true;
  } catch (err) {
    console.error("AFK REPLY ERROR:", err?.message || err);
    await releaseAfkReplyClaim(storedOwnerJid, status.sessionId, claimKey, claimField, filePath)
      .catch(releaseError => console.error("AFK REPLY CLAIM RELEASE ERROR:", releaseError?.message || releaseError));
    return false;
  }
}

async function notifyMentionedAfkUsers(sock, msg, senderJid, filePath) {
  const mentioned = getContextInfo(msg)?.mentionedJid;
  if (!Array.isArray(mentioned) || !mentioned.length) return;
  const byJid = await getActiveOwnerStatuses(sock, msg.key.remoteJid, filePath);
  const notify = [];
  const notifiedOwners = new Set();
  for (const rawJid of mentioned) {
    const target = await resolveUserJid(sock, rawJid);
    if (!target || target === senderJid) continue;
    const status = byJid.get(target);
    if (!status || notifiedOwners.has(status.jid)) continue;
    notifiedOwners.add(status.jid);
    if (await notifyAfkOwner(sock, msg, senderJid, status, "group", filePath)) notify.push(status);
  }
  return notify;
}

async function notifyPrivateAfkOwner(sock, msg, senderJid, filePath) {
  const selfJids = [sock?.user?.id, sock?.user?.lid].filter(Boolean);
  if (!selfJids.length) return;
  const byJid = await getActiveOwnerStatuses(sock, msg.key.remoteJid, filePath);
  const notifiedOwners = new Set();
  for (const selfJid of selfJids) {
    const resolvedSelf = await resolveUserJid(sock, selfJid);
    const status = byJid.get(resolvedSelf) || byJid.get(normalizeJid(selfJid));
    if (!status || notifiedOwners.has(status.jid)) continue;
    notifiedOwners.add(status.jid);
    await notifyAfkOwner(sock, msg, senderJid, status, "private", filePath);
  }
}

async function processAfkMessage(sock, msg, { filePath } = {}) {
  try {
    if (!msg?.key || !msg.message || msg.key.remoteJid === "status@broadcast" || msg.key.fromMe === true) return;
    const senderJid = await getSenderJid(sock, msg);
    if (!senderJid) return;
    if (msg.key.remoteJid?.endsWith("@g.us")) {
      await notifyMentionedAfkUsers(sock, msg, senderJid, filePath);
    } else {
      await notifyPrivateAfkOwner(sock, msg, senderJid, filePath);
    }
  } catch (err) {
    console.error("AFK MESSAGE PROCESSING ERROR:", err?.message || err);
  }
}

function resetNotificationCooldowns() {
  // Retained for compatibility with existing test and utility callers. Reply
  // tracking is persisted on each AFK session rather than process-local.
}

module.exports = {
  DEFAULT_REASON,
  extractText,
  getSenderJid,
  isPrimaryOwnerJid,
  getActiveOwnerStatuses,
  resolveUserJid,
  formatElapsed,
  processAfkMessage,
  resetNotificationCooldowns
};
