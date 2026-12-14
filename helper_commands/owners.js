/**
 * Owner detection shared by the message handler and owner-only commands.
 */

const config = require("../config");

/**
 * Reduce a WhatsApp JID ("96170123456:12@s.whatsapp.net") to its digits.
 * @param {string|null|undefined} jid
 * @returns {string|null}
 */
function jidToNumber(jid) {
  if (!jid || typeof jid !== "string") return null;
  const user = jid.split("@")[0].split(":")[0];
  const digits = user.replace(/\D/g, "");
  return digits || null;
}

/**
 * Resolve the sender's phone number. Senders addressed by LID (@lid) need the
 * socket's LID → phone mapping; phone-number JIDs (@s.whatsapp.net) are used as-is.
 */
async function getSenderNumber(sock, msg) {
  const jid = msg?.key?.participant || msg?.key?.remoteJid;
  if (!jid) return null;

  if (jid.endsWith("@s.whatsapp.net")) return jidToNumber(jid);

  const store = sock?.signalRepository?.lidMapping;
  if (!store || typeof store.getPNForLID !== "function") return null;

  try {
    return jidToNumber(await store.getPNForLID(jid));
  } catch {
    return null;
  }
}

/**
 * @returns {Promise<boolean>} true when the message comes from the bot's own
 * account or from a number listed in OWNERS.
 */
async function isOwner(sock, msg, owners = config.owners) {
  if (!msg || !msg.key) return false;
  if (msg.key.fromMe === true) return true;

  const number = await getSenderNumber(sock, msg);
  if (!number) return false;

  return owners.includes(number);
}

/**
 * Verify the first configured owner only. Used by commands that are reserved
 * for Echo's primary owner without changing the shared isOwner policy.
 */
async function isPrimaryOwner(sock, msg, owners = config.owners) {
  const primaryOwner = Array.isArray(owners) ? owners[0] : null;
  if (typeof primaryOwner !== "string" || !primaryOwner || !msg?.key) return false;

  let number;
  if (msg.key.fromMe === true) {
    const ownJid = sock?.user?.id || sock?.user?.lid;
    if (!ownJid) return false;
    number = await getSenderNumber(sock, { key: { participant: ownJid } });
  } else {
    number = await getSenderNumber(sock, msg);
  }
  return Boolean(number && number === primaryOwner);
}

module.exports = { isOwner, isPrimaryOwner, getSenderNumber, jidToNumber };
