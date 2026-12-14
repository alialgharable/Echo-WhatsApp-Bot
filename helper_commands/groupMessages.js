const path = require("path");
const { readJson, writeJson } = require("../utils/jsonStore");
const { isOwner } = require("./owners");
const { resolveGroupTarget, commandBody } = require("./groupTarget");

const GROUPS_FILE = path.join(__dirname, "../data/groups.json");
const DEFAULTS = {
  welcome: { enabled: false, message: "Welcome @user to @group!" },
  goodbye: { enabled: false, message: "Goodbye @user!" }
};
const updateQueues = new Map();
const recentEvents = new Map();
const EVENT_DEDUPE_TTL_MS = 5 * 60 * 1000;
const MAX_EVENT_KEYS = 2000;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeGroups(value) {
  return isRecord(value) ? value : {};
}

async function readGroups(filePath = GROUPS_FILE) {
  return normalizeGroups(await readJson(filePath, {}));
}

async function getGroupSettings(groupId, filePath = GROUPS_FILE) {
  const groups = await readGroups(filePath);
  const stored = isRecord(groups[groupId]) ? groups[groupId] : {};
  const settings = {};
  for (const feature of Object.keys(DEFAULTS)) {
    const current = isRecord(stored[feature]) ? stored[feature] : {};
    settings[feature] = {
      enabled: current.enabled === true,
      message: typeof current.message === "string" && current.message.trim()
        ? current.message
        : DEFAULTS[feature].message
    };
  }
  return settings;
}

function updateGroupSection(groupId, section, defaults, patchOrUpdate, filePath = GROUPS_FILE) {
  const resolvedPath = path.resolve(filePath);
  const previous = updateQueues.get(resolvedPath) || Promise.resolve();
  const current = previous.catch(() => {}).then(async () => {
    const groups = await readGroups(resolvedPath);
    const storedGroup = isRecord(groups[groupId]) ? groups[groupId] : {};
    const storedSection = isRecord(storedGroup[section]) ? storedGroup[section] : {};
    const currentSection = { ...defaults, ...storedSection };
    const patch = typeof patchOrUpdate === "function" ? patchOrUpdate(currentSection) : patchOrUpdate;
    groups[groupId] = {
      ...storedGroup,
      [section]: { ...currentSection, ...patch }
    };
    await writeJson(resolvedPath, groups);
    return groups[groupId][section];
  });

  updateQueues.set(resolvedPath, current);
  current.then(
    () => { if (updateQueues.get(resolvedPath) === current) updateQueues.delete(resolvedPath); },
    () => { if (updateQueues.get(resolvedPath) === current) updateQueues.delete(resolvedPath); }
  );
  return current;
}

function updateGroupSettings(groupId, feature, patch, filePath = GROUPS_FILE) {
  if (!Object.hasOwn(DEFAULTS, feature)) return Promise.reject(new Error("Unknown group message feature"));
  return updateGroupSection(groupId, feature, DEFAULTS[feature], patch, filePath)
    .then(() => getGroupSettings(groupId, filePath));
}

function isGroupJid(jid) {
  return typeof jid === "string" && jid.endsWith("@g.us");
}

async function configureGroupMessage({ sock, msg, args = [], feature, mode, filePath = GROUPS_FILE }) {
  const jid = msg?.key?.remoteJid;
  const reply = (text) => sock.sendMessage(jid, { text }, { quoted: msg });
  let authorized = false;
  try {
    authorized = await isOwner(sock, msg);
  } catch {
    // Authorization errors fail closed.
  }
  if (!authorized) return reply("❌ This group setting is restricted to the bot owner.");
  if (!Object.hasOwn(DEFAULTS, feature)) return reply("❌ Unknown group message setting.");

  const example = mode === "toggle" ? `\`.${feature} #2 on\`` : `\`.set${feature} #2 <message>\``;
  const target = await resolveGroupTarget(sock, msg, args, example);
  if (target.error) return reply(target.error);
  const groupId = target.groupId;
  const where = target.explicit ? ` for *${target.groupName}*` : "";
  const values = target.rest;

  let patch;
  if (mode === "toggle") {
    const value = String(values[0] || "").toLowerCase();
    if (values.length !== 1 || !["on", "off"].includes(value)) {
      return reply(`Usage: .${feature} [#group] on|off`);
    }
    patch = { enabled: value === "on" };
  } else if (mode === "message") {
    // Raw text keeps line breaks; fall back to args when unavailable.
    const message = (commandBody(msg, target.explicit) || values.join(" ")).trim();
    if (!message) {
      return reply(`Usage: .set${feature} [#group] <message>\nPlaceholders: @user (mentions the member), @group (group name)`);
    }
    if (message.length > 1000) return reply("❌ That message is too long (max 1000 characters).");
    patch = { message };
  } else {
    return reply("❌ Invalid group message setting operation.");
  }

  try {
    await updateGroupSettings(groupId, feature, patch, filePath);
    return reply(mode === "toggle"
      ? `✅ ${feature === "welcome" ? "Welcome" : "Goodbye"} messages turned ${patch.enabled ? "on" : "off"}${where}.`
      : `✅ Custom ${feature} message saved${where}.`);
  } catch (err) {
    console.error("GROUP MESSAGE CONFIG ERROR:", err?.message || err);
    return reply("❌ Could not save this group setting. Please try again later.");
  }
}

function participantJid(participant) {
  const jid = typeof participant === "string"
    ? participant
    : participant?.id || participant?.phoneNumber;
  return typeof jid === "string" && /@(s\.whatsapp\.net|lid)$/.test(jid) ? jid : null;
}

function renderParticipantMessage(template, { participantId, groupName }) {
  let text = String(template);
  const mentions = [];
  if (/@user\b/.test(text)) {
    if (participantId) {
      const localId = participantId.slice(0, participantId.lastIndexOf("@"));
      text = text.replace(/@user\b/g, `@${localId}`);
      mentions.push(participantId);
    } else {
      text = text.replace(/@user\b/g, "a member");
    }
  }
  text = text.replace(/@group\b/g, groupName || "this group");
  return { text, mentions };
}

function claimEvent(groupId, action, participantId) {
  const now = Date.now();
  for (const [key, timestamp] of recentEvents) {
    if (now - timestamp > EVENT_DEDUPE_TTL_MS) recentEvents.delete(key);
  }
  const key = `${groupId}\u0000${action}\u0000${participantId}`;
  if (recentEvents.has(key)) return false;
  recentEvents.set(key, now);
  while (recentEvents.size > MAX_EVENT_KEYS) {
    recentEvents.delete(recentEvents.keys().next().value);
  }
  return true;
}

async function handleParticipantUpdate(sock, update, { filePath = GROUPS_FILE } = {}) {
  try {
    const groupId = update?.id;
    const feature = update?.action === "add" ? "welcome" : update?.action === "remove" ? "goodbye" : null;
    if (!isGroupJid(groupId) || !feature || !Array.isArray(update.participants)) return;

    const config = await getGroupSettings(groupId, filePath);
    const setting = config[feature];
    if (!setting.enabled) return;

    let groupName = "this group";
    try {
      const metadata = await sock.groupMetadata(groupId);
      if (typeof metadata?.subject === "string" && metadata.subject.trim()) groupName = metadata.subject.trim();
    } catch {
      // Sending with a generic group label is still useful if metadata is unavailable.
    }

    for (const participant of update.participants) {
      const jid = participantJid(participant);
      // Without a verified JID there is no safe WhatsApp mention target.
      if (!jid || !claimEvent(groupId, update.action, jid)) continue;

      const content = renderParticipantMessage(setting.message, { participantId: jid, groupName });
      try {
        await sock.sendMessage(groupId, content);
      } catch (err) {
        console.error("GROUP PARTICIPANT MESSAGE ERROR:", err?.message || err);
      }
    }
  } catch (err) {
    console.error("GROUP PARTICIPANT UPDATE ERROR:", err?.message || err);
  }
}

module.exports = {
  GROUPS_FILE,
  DEFAULTS,
  getGroupSettings,
  readGroups,
  updateGroupSection,
  updateGroupSettings,
  configureGroupMessage,
  handleParticipantUpdate,
  renderParticipantMessage,
  participantJid
};
