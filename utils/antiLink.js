const net = require("net");
const { domainToASCII } = require("url");
const { prefix } = require("../helper_commands/settings");
const { isOwner, getSenderNumber } = require("../helper_commands/owners");
const { resolveUserJid } = require("./afk");
const { unwrapMessage } = require("./messageUtils");
const { GROUPS_FILE, readGroups, updateGroupSection } = require("../helper_commands/groupMessages");

// Moderation stays disabled until enabled; when enabled, deletion is the default action.
const DEFAULT_ANTILINK = Object.freeze({ enabled: false, action: "delete", allowedDomains: [], exemptUsers: [] });

/** Phone numbers in international format, digits only (same rule as OWNERS). */
function normalizeNumber(value) {
  const digits = String(value || "").replace(/\D/g, "").replace(/^00/, "");
  return digits.length >= 7 && digits.length <= 15 && !digits.startsWith("0") ? digits : null;
}
const WARNING_COOLDOWN_MS = 30 * 1000;
const MAX_WARNING_KEYS = 2000;
const warningCooldowns = new Map();

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeDomain(input) {
  if (typeof input !== "string") return null;
  let domain = input.trim().toLowerCase();
  if (!domain || /[\s/@:#?*\\]/.test(domain) || domain.includes("://")) return null;
  domain = domain.replace(/\.+$/, "");
  const ascii = domainToASCII(domain).toLowerCase();
  if (!ascii || ascii.length > 253 || net.isIP(ascii)) return null;
  const labels = ascii.split(".");
  if (labels.length < 2) return null;
  if (labels.some(label => !label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) return null;
  const tld = labels[labels.length - 1];
  if (!/^(?:[a-z]{2,}|xn--[a-z0-9-]{2,})$/.test(tld)) return null;
  return ascii;
}

function trimUrlPunctuation(value) {
  let result = value;
  while (/[.,!?;:'"`]/.test(result.slice(-1))) result = result.slice(0, -1);
  for (const [open, close] of [["(", ")"], ["[", "]"], ["{", "}"]]) {
    while (result.endsWith(close) && (result.match(new RegExp(`\\${close}`, "g")) || []).length >
      (result.match(new RegExp(`\\${open}`, "g")) || []).length) {
      result = result.slice(0, -1);
    }
  }
  return result;
}

function normalizeHostname(hostname) {
  if (typeof hostname !== "string" || !hostname) return null;
  let host = hostname.toLowerCase().replace(/\.+$/, "");
  if (host.startsWith("[") && host.endsWith("]")) {
    const address = host.slice(1, -1);
    return net.isIP(address) === 6 ? `[${address}]` : null;
  }
  if (net.isIP(host)) return host;
  const ascii = domainToASCII(host).toLowerCase();
  if (!ascii || ascii.length > 253) return null;
  const labels = ascii.split(".");
  if (labels.length < 2 || labels.some(label => !label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) return null;
  const tld = labels[labels.length - 1];
  if (!/^(?:[a-z]{2,}|xn--[a-z0-9-]{2,})$/.test(tld)) return null;
  return ascii;
}

const LINK_PATTERN = /(?:https?:\/\/|www\.)[^\s<>"'`]+|(?<![\p{L}\p{N}_@])(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.)+[\p{L}\p{N}-]{2,}(?::\d{1,5})?(?:[/?#][^\s<>"'`]*)?/giu;

function findLinks(text) {
  if (typeof text !== "string" || !text) return [];
  const links = [];
  const pattern = new RegExp(LINK_PATTERN.source, LINK_PATTERN.flags);
  for (const match of text.matchAll(pattern)) {
    const raw = trimUrlPunctuation(match[0]);
    if (!raw) continue;
    const explicit = /^https?:\/\//i.test(raw);
    const candidate = explicit ? raw : `https://${raw}`;
    try {
      const parsed = new URL(candidate);
      if (!['http:', 'https:'].includes(parsed.protocol)) continue;
      const hostname = normalizeHostname(parsed.hostname);
      if (hostname) links.push({ raw, hostname, valid: true });
      else if (explicit || /^www\./i.test(raw)) links.push({ raw, hostname: null, valid: false });
    } catch {
      const bareHostname = raw.split(/[/:?#]/, 1)[0];
      if (explicit || /^www\./i.test(raw) || normalizeHostname(bareHostname)) {
        links.push({ raw, hostname: null, valid: false });
      }
    }
  }
  return links;
}

/**
 * A hostname is allowed when it equals an allowed domain or is a subdomain of
 * it: "youtube.com" allows "www.youtube.com" and "m.youtube.com", but not
 * "youtube.com.fake-site.example" or "notyoutube.com" (label boundary match,
 * never substring matching).
 */
function isHostnameAllowed(hostname, allowedDomains = []) {
  const host = normalizeHostname(hostname);
  if (!host || !Array.isArray(allowedDomains)) return false;
  return allowedDomains.some(entry => {
    const domain = normalizeDomain(entry);
    return Boolean(domain) && (host === domain || host.endsWith(`.${domain}`));
  });
}

function extractMessageText(msg) {
  const { message } = unwrapMessage(msg?.message);
  if (!message) return "";
  return message.conversation || message.extendedTextMessage?.text ||
    message.imageMessage?.caption || message.videoMessage?.caption ||
    message.documentMessage?.caption || message.documentWithCaptionMessage?.message?.documentMessage?.caption || "";
}

function senderJidFromMessage(msg) {
  const jid = msg?.key?.remoteJid;
  if (typeof jid !== "string" || !jid.endsWith("@g.us")) return null;
  return msg?.key?.participant || null;
}

function claimWarning(groupId, senderJid, now = Date.now()) {
  for (const [key, timestamp] of warningCooldowns) {
    if (now - timestamp >= WARNING_COOLDOWN_MS) warningCooldowns.delete(key);
  }
  const key = `${groupId}\u0000${senderJid}`;
  if (warningCooldowns.has(key)) return false;
  warningCooldowns.set(key, now);
  while (warningCooldowns.size > MAX_WARNING_KEYS) warningCooldowns.delete(warningCooldowns.keys().next().value);
  return true;
}

async function getAntiLinkSettings(groupId, filePath = GROUPS_FILE) {
  const groups = await readGroups(filePath);
  const group = isRecord(groups[groupId]) ? groups[groupId] : {};
  const stored = isRecord(group.antilink) ? group.antilink : {};
  const allowedDomains = Array.isArray(stored.allowedDomains)
    ? [...new Set(stored.allowedDomains.map(normalizeDomain).filter(Boolean))]
    : [];
  const exemptUsers = Array.isArray(stored.exemptUsers)
    ? [...new Set(stored.exemptUsers.map(normalizeNumber).filter(Boolean))]
    : [];
  return {
    enabled: stored.enabled === true,
    action: stored.action === "warn" ? "warn" : "delete",
    allowedDomains,
    exemptUsers
  };
}

function participantJids(participant) {
  if (!participant) return [];
  return [participant.id, participant.phoneNumber, participant.lid].filter(value => typeof value === "string");
}

async function matchesParticipant(sock, candidateJids, jid) {
  const target = await resolveUserJid(sock, jid);
  for (const candidate of candidateJids) {
    if (await resolveUserJid(sock, candidate) === target) return true;
  }
  return false;
}

function participantIsAdmin(participant) {
  return participant?.admin === "admin" || participant?.admin === "superadmin" ||
    participant?.isAdmin === true || participant?.isSuperAdmin === true;
}

async function isGroupOwner(sock, metadata, senderJid) {
  return matchesParticipant(sock, [metadata?.owner, metadata?.ownerPn].filter(Boolean), senderJid);
}

async function isGroupAdmin(sock, metadata, senderJid) {
  if (await isGroupOwner(sock, metadata, senderJid)) return true;
  if (!Array.isArray(metadata?.participants)) return false;
  for (const participant of metadata.participants) {
    if (participantIsAdmin(participant) && await matchesParticipant(sock, participantJids(participant), senderJid)) return true;
  }
  return false;
}

async function isBotGroupAdmin(sock, metadata) {
  const botJids = [sock?.user?.id, sock?.user?.lid].filter(Boolean);
  if (!botJids.length) return false;
  for (const botJid of botJids) {
    if (await matchesParticipant(sock, [metadata?.owner, metadata?.ownerPn].filter(Boolean), botJid)) return true;
  }
  if (!Array.isArray(metadata?.participants)) return false;
  for (const botJid of botJids) {
    for (const participant of metadata.participants) {
      if (participantIsAdmin(participant) && await matchesParticipant(sock, participantJids(participant), botJid)) return true;
    }
  }
  return false;
}

async function isConfiguredOwner(sock, msg, metadata, senderJid) {
  try {
    if (await isOwner(sock, msg)) return true;
  } catch {
    // An authorization lookup failure must never cause a likely owner to be moderated.
    return true;
  }
  // A Baileys participant record may provide the PN when the event key uses an
  // unmapped LID; verify that alias through the same owner authorization helper.
  if (senderJid?.endsWith("@lid") && Array.isArray(metadata?.participants)) {
    for (const participant of metadata.participants) {
      if (await matchesParticipant(sock, [participant.id, participant.lid].filter(Boolean), senderJid) && participant.phoneNumber) {
        try {
          if (await isOwner(sock, { key: { ...msg.key, participant: participant.phoneNumber, fromMe: false } })) return true;
        } catch {
          return true;
        }
      }
    }
  }
  return false;
}

function isAntiLinkCommand(msg) {
  const text = extractMessageText(msg).trim();
  if (!text.startsWith(prefix)) return false;
  return text.slice(prefix.length).trim().split(/\s+/, 1)[0]?.toLowerCase() === "antilink";
}

async function sendWarning(sock, groupId, senderJid, text) {
  if (!claimWarning(groupId, senderJid || "unknown")) return false;
  const content = { text };
  const localId = senderJid?.split("@")[0];
  if (senderJid && localId) {
    content.text = `@${localId} ${text}`;
    content.mentions = [senderJid];
  }
  try {
    await sock.sendMessage(groupId, content);
    return true;
  } catch (err) {
    console.error("ANTI-LINK WARNING ERROR:", err?.message || err);
    return false;
  }
}

/** Moderate one incoming group message. Allowed domains also cover their subdomains (see isHostnameAllowed). */
async function moderateIncomingMessage(sock, msg, { filePath = GROUPS_FILE } = {}) {
  try {
    const groupId = msg?.key?.remoteJid;
    if (!groupId?.endsWith("@g.us") || groupId === "status@broadcast" || msg.key.fromMe === true || isAntiLinkCommand(msg)) {
      return { moderated: false, reason: "not-eligible" };
    }
    const links = findLinks(extractMessageText(msg));
    if (!links.length) return { moderated: false, reason: "no-links" };

    const rawSenderJid = senderJidFromMessage(msg);
    if (!rawSenderJid) return { moderated: false, reason: "sender-unavailable" };
    const senderJid = await resolveUserJid(sock, rawSenderJid);
    if (!senderJid) return { moderated: false, reason: "sender-unavailable" };

    const botJids = [sock?.user?.id, sock?.user?.lid].filter(Boolean);
    for (const botJid of botJids) {
      if (await resolveUserJid(sock, botJid) === senderJid) return { moderated: false, reason: "bot" };
    }

    let owner;
    try {
      owner = await isOwner(sock, msg);
    } catch {
      // Fail closed on uncertain owner identity to avoid moderating the actual owner.
      return { moderated: false, reason: "owner-check-unavailable" };
    }
    if (owner) return { moderated: false, reason: "owner" };

    const settings = await getAntiLinkSettings(groupId, filePath);
    if (!settings.enabled) return { moderated: false, reason: "disabled" };
    const offendingLinks = links.filter(link => !link.hostname || !isHostnameAllowed(link.hostname, settings.allowedDomains));
    if (!offendingLinks.length) return { moderated: false, reason: "allowed" };

    let metadata = null;
    try {
      metadata = await sock.groupMetadata(groupId);
    } catch {
      // Missing metadata does not imply the sender is an admin.
    }
    if (await isConfiguredOwner(sock, msg, metadata, senderJid)) {
      return { moderated: false, reason: "owner" };
    }
    // An unmapped LID could belong to an OWNERS phone number. Do not risk
    // moderating that account when neither the socket nor group metadata can
    // verify the alias.
    if (rawSenderJid.toLowerCase().endsWith("@lid") && senderJid.toLowerCase().endsWith("@lid")) {
      return { moderated: false, reason: "sender-identity-unresolved" };
    }
    if (settings.exemptUsers.length) {
      let senderNumber = null;
      try {
        senderNumber = await getSenderNumber(sock, msg);
      } catch {
        // unresolved identity: not exempt
      }
      if (senderNumber && settings.exemptUsers.includes(senderNumber)) {
        return { moderated: false, reason: "exempt-user" };
      }
    }
    if (await isGroupAdmin(sock, metadata, senderJid)) return { moderated: false, reason: "group-admin" };

    if (settings.action === "warn") {
      await sendWarning(sock, groupId, senderJid, "Please don’t share unapproved links in this group.");
      return { moderated: true, action: "warn", links: offendingLinks };
    }

    let failureText = "I detected an unapproved link, but couldn’t delete it because Echo’s group-admin permissions could not be verified.";
    if (await isBotGroupAdmin(sock, metadata)) {
      try {
        await sock.sendMessage(groupId, { delete: msg.key });
        return { moderated: true, action: "delete", links: offendingLinks };
      } catch (err) {
        console.error("ANTI-LINK DELETE ERROR:", err?.message || err);
        failureText = "I detected an unapproved link, but WhatsApp rejected the deletion attempt.";
      }
    }

    await sendWarning(sock, groupId, senderJid, failureText);
    return { moderated: true, action: "delete-failed", links: offendingLinks };
  } catch (err) {
    console.error("ANTI-LINK MODERATION ERROR:", err?.message || err);
    return { moderated: false, reason: "error" };
  }
}

function resetWarningCooldowns() {
  warningCooldowns.clear();
}

module.exports = {
  DEFAULT_ANTILINK,
  normalizeNumber,
  normalizeDomain,
  normalizeHostname,
  findLinks,
  isHostnameAllowed,
  extractMessageText,
  getAntiLinkSettings,
  updateGroupSection,
  isAntiLinkCommand,
  moderateIncomingMessage,
  resetWarningCooldowns,
  _claimWarning: claimWarning
};
