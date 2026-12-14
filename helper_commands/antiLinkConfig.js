const { isOwner, getSenderNumber } = require("./owners");
const { GROUPS_FILE, updateGroupSection } = require("./groupMessages");
const { resolveGroupTarget, isGroupJid } = require("./groupTarget");
const { DEFAULT_ANTILINK, normalizeDomain, normalizeNumber, getAntiLinkSettings } = require("../utils/antiLink");
const { getContextInfo } = require("../utils/messageUtils");

const USAGE =
  "Usage: .antilink [#group] on|off|status\n" +
  "  allow <domain> | remove <domain>\n" +
  "  action delete|warn\n" +
  "  exempt <number or @mention> | unexempt <number or @mention>";

/**
 * Number to exempt: the first @mention in the command, otherwise a typed number.
 * Mentions may be LIDs; they are resolved to phone numbers like the owner check.
 */
async function exemptTarget(sock, msg, value) {
  const mentioned = getContextInfo(msg)?.mentionedJid?.[0];
  if (mentioned) {
    try {
      return normalizeNumber(await getSenderNumber(sock, { key: { participant: mentioned } }));
    } catch {
      return null;
    }
  }
  return normalizeNumber(value);
}

async function configureAntiLink({ sock, msg, args = [], filePath = GROUPS_FILE }) {
  const jid = msg?.key?.remoteJid;
  const reply = text => sock.sendMessage(jid, { text }, { quoted: msg });
  let authorized = false;
  try {
    authorized = await isOwner(sock, msg);
  } catch {
    // Owner verification failures are denied.
  }
  if (!authorized) return reply("❌ Anti-link settings are restricted to the bot owner.");

  const target = await resolveGroupTarget(sock, msg, args, "`.antilink #2 on`");
  if (target.error) return reply(target.error);
  const groupId = target.groupId;
  const where = target.explicit ? ` for *${target.groupName}*` : "";

  const [subcommand, ...values] = target.rest;
  const operation = String(subcommand || "").toLowerCase();

  if (operation === "status" && values.length === 0) {
    try {
      const settings = await getAntiLinkSettings(groupId, filePath);
      return reply(
        `🔗 Anti-link${where}: ${settings.enabled ? "on" : "off"}\n` +
        `Action: ${settings.action}\n` +
        `Allowed domains (with subdomains): ${settings.allowedDomains.length ? settings.allowedDomains.join(", ") : "none"}\n` +
        `Exempt numbers: ${settings.exemptUsers.length ? settings.exemptUsers.map(n => `+${n}`).join(", ") : "none"}\n` +
        "Always exempt: the bot owner, group admins and Echo itself."
      );
    } catch (err) {
      console.error("ANTI-LINK STATUS ERROR:", err?.message || err);
      return reply("❌ Could not read anti-link settings.");
    }
  }

  let patchOrUpdate;
  let done;
  if (["on", "off"].includes(operation) && values.length === 0) {
    patchOrUpdate = { enabled: operation === "on" };
    done = s => `✅ Anti-link moderation turned ${s.enabled ? "on" : "off"}${where}.`;
  } else if (["allow", "remove"].includes(operation) && values.length === 1) {
    const domain = normalizeDomain(values[0]);
    if (!domain) return reply("❌ Enter a valid domain only, such as `example.com` (no scheme or path).\n" + USAGE);
    patchOrUpdate = current => {
      const domains = Array.isArray(current.allowedDomains)
        ? [...new Set(current.allowedDomains.map(normalizeDomain).filter(Boolean))]
        : [];
      if (operation === "allow" && !domains.includes(domain)) domains.push(domain);
      if (operation === "remove") return { allowedDomains: domains.filter(item => item !== domain) };
      return { allowedDomains: domains };
    };
    done = () => `✅ ${operation === "allow" ? "Allowed" : "Removed"} ${domain}${operation === "allow" ? " (and its subdomains)" : ""}${where}.`;
  } else if (operation === "action" && values.length === 1 && ["delete", "warn"].includes(values[0].toLowerCase())) {
    patchOrUpdate = { action: values[0].toLowerCase() };
    done = s => `✅ Anti-link action set to ${s.action}${where}.`;
  } else if (["exempt", "unexempt"].includes(operation) && values.length >= 1) {
    const number = await exemptTarget(sock, msg, values.join(""));
    if (!number) {
      return reply("❌ Give a full phone number with country code (e.g. `.antilink exempt 96170123456`) or @mention the member.");
    }
    patchOrUpdate = current => {
      const list = Array.isArray(current.exemptUsers)
        ? [...new Set(current.exemptUsers.map(normalizeNumber).filter(Boolean))]
        : [];
      if (operation === "exempt" && !list.includes(number)) list.push(number);
      return { exemptUsers: operation === "exempt" ? list : list.filter(n => n !== number) };
    };
    done = () => `✅ +${number} ${operation === "exempt" ? "is now exempt from" : "is no longer exempt from"} anti-link${where}.`;
  } else {
    return reply(`❌ Invalid anti-link command.\n${USAGE}`);
  }

  try {
    const settings = await updateGroupSection(groupId, "antilink", DEFAULT_ANTILINK, patchOrUpdate, filePath);
    return reply(done(settings));
  } catch (err) {
    console.error("ANTI-LINK CONFIG ERROR:", err?.message || err);
    return reply("❌ Could not save anti-link settings. Please try again later.");
  }
}

module.exports = { configureAntiLink, isGroupJid };
