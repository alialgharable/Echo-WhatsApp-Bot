/**
 * Which group an owner-only group setting command applies to.
 *
 * - Inside a group, with no target: that group.
 * - Anywhere, with a target as the first argument: "#<n>" from `.groups`, or
 *   a full group ID ("123...@g.us"). Echo must be a member of that group.
 * - In a private chat without a target: an error explaining the syntax.
 *
 * The owner check itself happens before this (handler ownerOnly + command).
 */

const { unwrapMessage } = require("../utils/messageUtils");

const TARGET_PATTERN = /^(?:#\d{1,3}|\d[\d-]{4,}@g\.us)$/i;

function isGroupJid(jid) {
  return typeof jid === "string" && jid.endsWith("@g.us");
}

/** True when the token is a group target (#n or a group ID). */
function isTargetToken(token) {
  return typeof token === "string" && TARGET_PATTERN.test(token);
}

/**
 * Groups Echo is a member of, sorted by name so `#n` numbers are stable
 * between `.groups` and the next command.
 * @returns {Promise<Array<{ id: string, subject: string, size: number }>>}
 */
async function listGroups(sock) {
  const all = await sock.groupFetchAllParticipating();
  return Object.values(all || {})
    .filter((g) => isGroupJid(g?.id))
    .map((g) => ({
      id: g.id,
      subject: typeof g.subject === "string" && g.subject.trim() ? g.subject.trim() : "(unnamed group)",
      size: Array.isArray(g.participants) ? g.participants.length : 0,
    }))
    .sort((a, b) => a.subject.localeCompare(b.subject, "en", { sensitivity: "base" }) || a.id.localeCompare(b.id));
}

/**
 * @param {object} sock
 * @param {object} msg
 * @param {string[]} args
 * @param {string} usageExample e.g. "`.welcome #2 on`"
 * @returns {Promise<{ groupId: string, groupName: string|null, rest: string[], explicit: boolean } | { error: string }>}
 */
async function resolveGroupTarget(sock, msg, args = [], usageExample = "`.welcome #2 on`") {
  const here = msg?.key?.remoteJid;
  const first = args[0];

  if (isTargetToken(first)) {
    let groups;
    try {
      groups = await listGroups(sock);
    } catch (err) {
      console.error("GROUP TARGET: could not list groups:", err?.message || err);
      return { error: "❌ Could not load Echo's group list. Try again, or run the command inside the group." };
    }
    let group;
    if (first.startsWith("#")) {
      group = groups[Number(first.slice(1)) - 1];
      if (!group) return { error: `❌ There is no group ${first}. Send \`.groups\` to see the numbered list.` };
    } else {
      group = groups.find((g) => g.id === first.toLowerCase());
      if (!group) return { error: "❌ Echo is not a member of that group." };
    }
    return { groupId: group.id, groupName: group.subject, rest: args.slice(1), explicit: true };
  }

  if (isGroupJid(here)) return { groupId: here, groupName: null, rest: args, explicit: false };

  return {
    error: "❌ In a private chat, say which group to change: put its number from `.groups` first, " +
           `for example ${usageExample}.`
  };
}

/**
 * The text after the command word, with line breaks preserved
 * (handler args are split on whitespace and lose them).
 * @param {object} msg
 * @param {boolean} dropTarget also remove a leading #n / group ID token
 */
function commandBody(msg, dropTarget = false) {
  const { message } = unwrapMessage(msg?.message);
  const text = message?.conversation || message?.extendedTextMessage?.text || "";
  let body = String(text).replace(/^\s*\S+/, "");
  if (dropTarget) {
    const m = body.match(/^\s*(\S+)/);
    if (m && isTargetToken(m[1])) body = body.slice(m[0].length);
  }
  return body.trim();
}

module.exports = { resolveGroupTarget, listGroups, commandBody, isTargetToken, isGroupJid };
