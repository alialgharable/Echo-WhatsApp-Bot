const { describe, it, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const config = require("../../config");
const { MockWASocket } = require("../mocks/mockSocket");
const { setAfkStatus, getAfkStatus } = require("../../helper_commands/afkStore");
const antilink = require("../../commands/antilink");
const { configureAntiLink } = require("../../helper_commands/antiLinkConfig");
const { getGroupSettings } = require("../../helper_commands/groupMessages");
const {
  DEFAULT_ANTILINK,
  normalizeDomain,
  findLinks,
  isHostnameAllowed,
  getAntiLinkSettings,
  updateGroupSection,
  moderateIncomingMessage,
  resetWarningCooldowns
} = require("../../utils/antiLink");
const handleIncomingMessage = require("../../handlers/handleIncomingMessage");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "echo-antilink-tests-"));
const groupsFile = path.join(root, "data", "groups.json");
const afkFile = path.join(root, "data", "afk.json");
const GROUP = "antilink-test@g.us";
const USER = "77777@s.whatsapp.net";
const BOT = "99999@s.whatsapp.net";

function userMessage({ sender = USER, id = `link-${Math.random()}`, text = "See https://bad.example/path" } = {}) {
  return {
    key: { remoteJid: GROUP, participant: sender, id, fromMe: false },
    message: { extendedTextMessage: { text, contextInfo: {} } }
  };
}

async function enable(settings = {}, groupId = GROUP) {
  await updateGroupSection(groupId, "antilink", DEFAULT_ANTILINK, { enabled: true, ...settings }, groupsFile);
}

function makeSocket({ user = BOT, participants = [], owner, failMetadata = false } = {}) {
  const sock = new MockWASocket();
  sock.user = { id: user };
  sock.groupMetadata = async () => {
    if (failMetadata) throw new Error("metadata unavailable");
    return { id: GROUP, subject: "Test group", owner, participants };
  };
  return sock;
}

beforeEach(async () => {
  resetWarningCooldowns();
  await fs.promises.rm(root, { recursive: true, force: true });
  await fs.promises.mkdir(root, { recursive: true });
});

after(async () => {
  await fs.promises.rm(root, { recursive: true, force: true });
});

describe("anti-link URL detection and domain rules", () => {
  it("detects HTTP and HTTPS URLs with paths, queries, fragments, and ports", () => {
    const links = findLinks("http://one.example/a https://two.example:8443/path?q=1#part");
    assert.deepStrictEqual(links.map(link => link.hostname), ["one.example", "two.example"]);
  });

  it("detects www and bare domains plus multiple links", () => {
    const links = findLinks("Visit www.first.example, then second.example/path and https://third.example");
    assert.deepStrictEqual(links.map(link => link.hostname), ["www.first.example", "second.example", "third.example"]);
  });

  it("handles terminal punctuation and balanced URL punctuation", () => {
    const links = findLinks("(https://example.com/a(b)). Next, example.net!");
    assert.deepStrictEqual(links.map(link => link.hostname), ["example.com", "example.net"]);
    assert.strictEqual(links[0].raw, "https://example.com/a(b)");
  });

  it("marks malformed explicit URLs as links without inventing a host", () => {
    const links = findLinks("broken https://%zz now");
    assert.strictEqual(links.length, 1);
    assert.strictEqual(links[0].hostname, null);
    assert.strictEqual(links[0].valid, false);
    const invalidPort = findLinks("example.com:99999");
    assert.strictEqual(invalidPort.length, 1);
    assert.strictEqual(invalidPort[0].valid, false);
  });

  it("avoids ordinary text and email addresses", () => {
    assert.deepStrictEqual(findLinks("hello there, this is ordinary text"), []);
    assert.deepStrictEqual(findLinks("contact person@example.com for details"), []);
  });

  it("normalizes valid domains and rejects schemes, paths, IPs, and malformed names", () => {
    assert.strictEqual(normalizeDomain("  YouTube.COM. "), "youtube.com");
    assert.strictEqual(normalizeDomain("bücher.example"), "xn--bcher-kva.example");
    for (const invalid of ["https://example.com", "example.com/path", "bad..example", "127.0.0.1", "*.example.com", "localhost"]) {
      assert.strictEqual(normalizeDomain(invalid), null, invalid);
    }
  });

  it("allows a domain and its subdomains, but never look-alikes", () => {
    assert.strictEqual(isHostnameAllowed("youtube.com", ["youtube.com"]), true);
    assert.strictEqual(isHostnameAllowed("www.youtube.com", ["youtube.com"]), true);
    assert.strictEqual(isHostnameAllowed("m.youtube.com", ["youtube.com"]), true);
    assert.strictEqual(isHostnameAllowed("a.b.youtube.com", ["youtube.com"]), true);
    assert.strictEqual(isHostnameAllowed("YOUTUBE.COM.", ["youtube.com"]), true);
    assert.strictEqual(isHostnameAllowed("youtube.com.fake-site.example", ["youtube.com"]), false);
    assert.strictEqual(isHostnameAllowed("notyoutube.com", ["youtube.com"]), false);
    assert.strictEqual(isHostnameAllowed("youtube.co", ["youtube.com"]), false);
    assert.strictEqual(isHostnameAllowed("evil-youtube.com", ["youtube.com"]), false);
    // allowing a subdomain does not allow its parent or siblings
    assert.strictEqual(isHostnameAllowed("youtube.com", ["music.youtube.com"]), false);
    assert.strictEqual(isHostnameAllowed("m.youtube.com", ["music.youtube.com"]), false);
  });
});

describe("anti-link configuration", () => {
  it("is owner-only (and can target a group from a private chat)", () => {
    assert.strictEqual(antilink.ownerOnly, true);
    assert.ok(!antilink.groupOnly);
  });

  it("rejects non-owners even when their group metadata says admin", async () => {
    const sock = makeSocket({ participants: [{ id: USER, admin: "admin" }] });
    const msg = userMessage({ text: ".antilink on" });
    await configureAntiLink({ sock, msg, args: ["on"], filePath: groupsFile });
    assert.match(sock.getLastMessage().content.text, /restricted to the bot owner/i);
    assert.strictEqual((await getAntiLinkSettings(GROUP, groupsFile)).enabled, false);
  });

  it("asks which group when configured from a private chat without a target", async () => {
    const sock = makeSocket();
    const msg = { key: { remoteJid: USER, fromMe: true }, message: { conversation: ".antilink on" } };
    await configureAntiLink({ sock, msg, args: ["on"], filePath: groupsFile });
    assert.match(sock.getLastMessage().content.text, /say which group/i);
    assert.strictEqual((await getAntiLinkSettings(GROUP, groupsFile)).enabled, false);
  });

  it("supports status, on/off, action changes, and sensible defaults", async () => {
    assert.deepStrictEqual(await getAntiLinkSettings(GROUP, groupsFile), {
      enabled: false, action: "delete", allowedDomains: [], exemptUsers: []
    });
    const sock = makeSocket();
    let msg = { key: { remoteJid: GROUP, fromMe: true }, message: { conversation: "" } };
    await configureAntiLink({ sock, msg, args: ["on"], filePath: groupsFile });
    await configureAntiLink({ sock, msg, args: ["action", "warn"], filePath: groupsFile });
    const statusSock = makeSocket();
    await configureAntiLink({ sock: statusSock, msg, args: ["status"], filePath: groupsFile });
    assert.match(statusSock.getLastMessage().content.text, /Anti-link: on/);
    assert.match(statusSock.getLastMessage().content.text, /Action: warn/);
    await configureAntiLink({ sock, msg, args: ["off"], filePath: groupsFile });
    assert.strictEqual((await getAntiLinkSettings(GROUP, groupsFile)).enabled, false);
  });

  it("normalizes allowlist entries, avoids duplicates, and removes only exact domains", async () => {
    const sock = makeSocket();
    const msg = { key: { remoteJid: GROUP, fromMe: true }, message: { conversation: "" } };
    await configureAntiLink({ sock, msg, args: ["allow", "YouTube.COM."], filePath: groupsFile });
    await configureAntiLink({ sock, msg, args: ["allow", "youtube.com"], filePath: groupsFile });
    await configureAntiLink({ sock, msg, args: ["allow", "www.youtube.com"], filePath: groupsFile });
    await configureAntiLink({ sock, msg, args: ["remove", "www.youtube.com"], filePath: groupsFile });
    assert.deepStrictEqual((await getAntiLinkSettings(GROUP, groupsFile)).allowedDomains, ["youtube.com"]);
    await configureAntiLink({ sock, msg, args: ["remove", "youtube.com"], filePath: groupsFile });
    assert.deepStrictEqual((await getAntiLinkSettings(GROUP, groupsFile)).allowedDomains, []);
  });

  it("rejects invalid domains and invalid subcommands with usage", async () => {
    const sock = makeSocket();
    const msg = { key: { remoteJid: GROUP, fromMe: true }, message: { conversation: "" } };
    await configureAntiLink({ sock, msg, args: ["allow", "https://youtube.com/path"], filePath: groupsFile });
    assert.match(sock.getLastMessage().content.text, /valid domain/i);
    await configureAntiLink({ sock, msg, args: ["action", "delete-all"], filePath: groupsFile });
    assert.match(sock.getLastMessage().content.text, /Usage:/);
  });

  it("preserves welcome/goodbye settings and concurrent updates", async () => {
    await updateGroupSection(GROUP, "welcome", { enabled: false, message: "Welcome @user" }, { enabled: true, message: "Hi @user" }, groupsFile);
    await Promise.all([
      updateGroupSection(GROUP, "antilink", DEFAULT_ANTILINK, { enabled: true }, groupsFile),
      updateGroupSection(GROUP, "goodbye", { enabled: false, message: "Bye @user" }, { enabled: true }, groupsFile)
    ]);
    const welcomeGoodbye = await getGroupSettings(GROUP, groupsFile);
    assert.strictEqual(welcomeGoodbye.welcome.message, "Hi @user");
    assert.strictEqual(welcomeGoodbye.goodbye.enabled, true);
    assert.strictEqual((await getAntiLinkSettings(GROUP, groupsFile)).enabled, true);
  });
});

describe("anti-link moderation", () => {
  it("does nothing while disabled or when every hostname is exactly allowed", async () => {
    const sock = makeSocket({ participants: [{ id: USER }, { id: BOT, admin: "admin" }] });
    assert.strictEqual((await moderateIncomingMessage(sock, userMessage(), { filePath: groupsFile })).reason, "disabled");
    await enable({ allowedDomains: ["bad.example"] });
    assert.strictEqual((await moderateIncomingMessage(sock, userMessage(), { filePath: groupsFile })).reason, "allowed");
    assert.strictEqual(sock.sentMessages.length, 0);
  });

  it("deletes an offending message with the actual Baileys key when Echo is admin", async () => {
    await enable({ action: "delete" });
    const msg = userMessage();
    const sock = makeSocket({ participants: [{ id: USER }, { id: BOT, admin: "admin" }] });
    const result = await moderateIncomingMessage(sock, msg, { filePath: groupsFile });
    assert.strictEqual(result.action, "delete");
    assert.deepStrictEqual(sock.getLastMessage().content, { delete: msg.key });
  });

  it("warns with a real sender mention without deleting", async () => {
    await enable({ action: "warn" });
    const sock = makeSocket({ participants: [{ id: USER }] });
    const result = await moderateIncomingMessage(sock, userMessage(), { filePath: groupsFile });
    assert.strictEqual(result.action, "warn");
    assert.deepStrictEqual(sock.getLastMessage().content.mentions, [USER]);
    assert.match(sock.getLastMessage().content.text, /unapproved links/i);
    assert.strictEqual(sock.sentMessages.some(item => item.content.delete), false);
  });

  it("exempts group admins, group owners, bot, and configured owners", async () => {
    await enable({ action: "warn" });
    const adminSocket = makeSocket({ participants: [{ id: USER, admin: "admin" }] });
    assert.strictEqual((await moderateIncomingMessage(adminSocket, userMessage(), { filePath: groupsFile })).reason, "group-admin");

    const ownerSocket = makeSocket({ owner: USER, participants: [{ id: USER }] });
    assert.strictEqual((await moderateIncomingMessage(ownerSocket, userMessage(), { filePath: groupsFile })).reason, "group-admin");

    const botMessage = userMessage({ sender: BOT });
    botMessage.key.fromMe = true;
    assert.strictEqual((await moderateIncomingMessage(makeSocket(), botMessage, { filePath: groupsFile })).reason, "not-eligible");

    assert.strictEqual((await moderateIncomingMessage(makeSocket(), userMessage({ sender: BOT }), { filePath: groupsFile })).reason, "bot");

    config.owners.push("77777");
    try {
      assert.strictEqual((await moderateIncomingMessage(makeSocket(), userMessage(), { filePath: groupsFile })).reason, "owner");
    } finally {
      config.owners.splice(config.owners.indexOf("77777"), 1);
    }
  });

  it("does not assume an admin exemption when metadata is unavailable", async () => {
    await enable({ action: "warn" });
    const sock = makeSocket({ failMetadata: true });
    const result = await moderateIncomingMessage(sock, userMessage(), { filePath: groupsFile });
    assert.strictEqual(result.action, "warn");
  });

  it("does not risk moderating an unmapped LID that could be the configured owner", async () => {
    await enable({ action: "warn" });
    const sock = makeSocket({ failMetadata: true });
    sock.signalRepository.lidMapping.getPNForLID = async () => null;
    const result = await moderateIncomingMessage(sock, userMessage({ sender: "123456@lid" }), { filePath: groupsFile });
    assert.strictEqual(result.reason, "sender-identity-unresolved");
    assert.strictEqual(sock.sentMessages.length, 0);
  });

  it("does not attempt deletion without verified bot admin permissions", async () => {
    await enable({ action: "delete" });
    const sock = makeSocket({ participants: [{ id: USER }, { id: BOT, admin: null }] });
    const result = await moderateIncomingMessage(sock, userMessage(), { filePath: groupsFile });
    assert.strictEqual(result.action, "delete-failed");
    assert.strictEqual(sock.sentMessages.some(item => item.content.delete), false);
    assert.match(sock.getLastMessage().content.text, /couldn’t delete/i);
  });

  it("reports delete failures truthfully and survives warning failures", async () => {
    await enable({ action: "delete" });
    const sock = makeSocket({ participants: [{ id: USER }, { id: BOT, admin: "admin" }] });
    sock.sendMessage = async (_jid, content) => {
      if (content.delete) throw new Error("delete failed");
      sock.sentMessages.push({ jid: GROUP, content });
    };
    const result = await moderateIncomingMessage(sock, userMessage(), { filePath: groupsFile });
    assert.strictEqual(result.action, "delete-failed");
    assert.match(sock.getLastMessage().content.text, /WhatsApp rejected the deletion attempt/i);

    resetWarningCooldowns();
    await enable({ action: "warn" });
    sock.sendMessage = async () => { throw new Error("send failed"); };
    await assert.doesNotReject(moderateIncomingMessage(sock, userMessage({ id: "warn-failure" }), { filePath: groupsFile }));
  });

  it("rate-limits repeated warnings, skips private/status messages, and deduplicates events", async () => {
    await enable({ action: "warn" });
    const sock = makeSocket({ participants: [{ id: USER }] });
    await moderateIncomingMessage(sock, userMessage({ id: "warning-one" }), { filePath: groupsFile });
    await moderateIncomingMessage(sock, userMessage({ id: "warning-two" }), { filePath: groupsFile });
    assert.strictEqual(sock.sentMessages.length, 1);

    const privateMsg = { ...userMessage(), key: { remoteJid: USER, fromMe: false, id: "private" } };
    assert.strictEqual((await moderateIncomingMessage(sock, privateMsg, { filePath: groupsFile })).reason, "not-eligible");
    const statusMsg = { ...userMessage(), key: { remoteJid: "status@broadcast", fromMe: false, id: "status" } };
    assert.strictEqual((await moderateIncomingMessage(sock, statusMsg, { filePath: groupsFile })).reason, "not-eligible");

    resetWarningCooldowns();
    const incoming = userMessage({ id: "duplicate-pipeline" });
    await handleIncomingMessage(sock, incoming, {
      afkFilePath: afkFile,
      antiLinkFilePath: groupsFile,
      commandHandler: async () => {}
    });
    await handleIncomingMessage(sock, incoming, {
      afkFilePath: afkFile,
      antiLinkFilePath: groupsFile,
      commandHandler: async () => {}
    });
    assert.strictEqual(sock.sentMessages.length, 2);
  });

  it("does not moderate .antilink configuration commands or run blocked commands", async () => {
    await enable({ action: "warn" });
    const sock = makeSocket({ participants: [{ id: USER }] });
    const configMsg = userMessage({ id: "config-link", text: ".antilink allow example.com" });
    assert.strictEqual((await moderateIncomingMessage(sock, configMsg, { filePath: groupsFile })).reason, "not-eligible");

    let commandCalls = 0;
    await handleIncomingMessage(sock, userMessage({ id: "blocked-command", text: ".say https://bad.example" }), {
      afkFilePath: afkFile,
      antiLinkFilePath: groupsFile,
      commandHandler: async () => { commandCalls++; }
    });
    assert.strictEqual(commandCalls, 0);
  });

  it("keeps AFK status active while moderating the returning sender's message", async () => {
    await enable({ action: "warn" });
    await setAfkStatus(USER, "away", afkFile);
    const sock = makeSocket({ participants: [{ id: USER }] });
    let commandCalls = 0;
    await handleIncomingMessage(sock, userMessage({ id: "afk-return-link" }), {
      afkFilePath: afkFile,
      antiLinkFilePath: groupsFile,
      commandHandler: async () => { commandCalls++; }
    });
    assert.strictEqual((await getAfkStatus(USER, afkFile)).reason, "away");
    assert.strictEqual(sock.sentMessages.length, 1);
    assert.strictEqual(commandCalls, 0);
  });
});

describe("Phase 5 completion: subdomains, exemptions and private-chat targets", () => {
  const OTHER = "120363000000000001@g.us";
  const OWNER_DM = "11111111111@s.whatsapp.net";
  const withGroups = (sock) => {
    sock.groupFetchAllParticipating = async () => ({
      [GROUP]: { id: GROUP, subject: "Beta team", participants: [{}, {}] },
      [OTHER]: { id: OTHER, subject: "Alpha club", participants: [{}] },
    });
    return sock;
  };
  const ownerDm = (text) => ({ key: { remoteJid: OWNER_DM, fromMe: true, id: `dm-${Math.random()}` }, message: { conversation: text } });

  it("moderation allows subdomains of an allowed domain but blocks look-alikes", async () => {
    await enable({ allowedDomains: ["youtube.com"] });
    const sock = makeSocket();
    for (const ok of ["https://www.youtube.com/watch?v=1", "m.youtube.com/shorts/x", "https://youtube.com"]) {
      const r = await moderateIncomingMessage(sock, userMessage({ text: ok }), { filePath: groupsFile });
      assert.strictEqual(r.moderated, false, ok);
    }
    const bad = await moderateIncomingMessage(sock, userMessage({ text: "https://youtube.com.fake-site.example/login" }), { filePath: groupsFile });
    assert.strictEqual(bad.moderated, true);
  });

  it("exempt numbers are not moderated; others still are", async () => {
    await enable({ action: "warn", exemptUsers: ["77777", "8888888888"] });
    // "77777" is too short to be a valid number and is dropped by validation
    assert.deepStrictEqual((await getAntiLinkSettings(GROUP, groupsFile)).exemptUsers, ["8888888888"]);

    const sock = makeSocket();
    const exempt = await moderateIncomingMessage(sock, userMessage({ sender: "8888888888@s.whatsapp.net" }), { filePath: groupsFile });
    assert.deepStrictEqual(exempt, { moderated: false, reason: "exempt-user" });
    const other = await moderateIncomingMessage(sock, userMessage({ sender: "5555555555@s.whatsapp.net" }), { filePath: groupsFile });
    assert.strictEqual(other.moderated, true);
  });

  it("owner can exempt and unexempt by number or @mention, and status lists them", async () => {
    const sock = withGroups(makeSocket());
    const inGroup = (text, mentionedJid) => ({
      key: { remoteJid: GROUP, fromMe: true, id: `cfg-${Math.random()}` },
      message: { extendedTextMessage: { text, contextInfo: mentionedJid ? { mentionedJid: [mentionedJid] } : {} } }
    });
    await configureAntiLink({ sock, msg: inGroup(".antilink exempt +961 70 123 456"), args: ["exempt", "+961", "70", "123", "456"], filePath: groupsFile });
    assert.match(sock.getLastMessage().content.text, /\+96170123456 is now exempt/);

    // a mention addressed by LID is resolved to the phone number
    sock.signalRepository.setCustomGetPN(async () => "4479111234567:2@s.whatsapp.net");
    await configureAntiLink({ sock, msg: inGroup(".antilink exempt @x", "123456789@lid"), args: ["exempt", "@x"], filePath: groupsFile });
    assert.deepStrictEqual((await getAntiLinkSettings(GROUP, groupsFile)).exemptUsers, ["96170123456", "4479111234567"]);

    await configureAntiLink({ sock, msg: inGroup(".antilink unexempt 96170123456"), args: ["unexempt", "96170123456"], filePath: groupsFile });
    assert.deepStrictEqual((await getAntiLinkSettings(GROUP, groupsFile)).exemptUsers, ["4479111234567"]);

    await configureAntiLink({ sock, msg: inGroup(".antilink status"), args: ["status"], filePath: groupsFile });
    const status = sock.getLastMessage().content.text;
    assert.match(status, /Exempt numbers: \+4479111234567/);
    assert.match(status, /with subdomains/);

    await configureAntiLink({ sock, msg: inGroup(".antilink exempt 12"), args: ["exempt", "12"], filePath: groupsFile });
    assert.match(sock.getLastMessage().content.text, /full phone number/);
  });

  it("non-owners cannot change exemptions", async () => {
    const sock = makeSocket({ participants: [{ id: USER, admin: "admin" }] });
    await configureAntiLink({ sock, msg: userMessage({ text: ".antilink exempt 96170123456" }), args: ["exempt", "96170123456"], filePath: groupsFile });
    assert.match(sock.getLastMessage().content.text, /restricted to the bot owner/i);
    assert.deepStrictEqual((await getAntiLinkSettings(GROUP, groupsFile)).exemptUsers, []);
  });

  it("owner configures a group from a private chat with #number or group ID", async () => {
    const sock = withGroups(makeSocket());
    // sorted by name: #1 Alpha club (OTHER), #2 Beta team (GROUP)
    await configureAntiLink({ sock, msg: ownerDm(".antilink #2 on"), args: ["#2", "on"], filePath: groupsFile });
    assert.match(sock.getLastMessage().content.text, /turned on for \*Beta team\*/);
    assert.strictEqual(sock.getLastMessage().jid, OWNER_DM, "reply goes to the private chat");
    assert.strictEqual((await getAntiLinkSettings(GROUP, groupsFile)).enabled, true);
    assert.strictEqual((await getAntiLinkSettings(OTHER, groupsFile)).enabled, false);

    await configureAntiLink({ sock, msg: ownerDm(`.antilink ${OTHER} allow example.com`), args: [OTHER, "allow", "example.com"], filePath: groupsFile });
    assert.deepStrictEqual((await getAntiLinkSettings(OTHER, groupsFile)).allowedDomains, ["example.com"]);
  });

  it("rejects unknown #numbers and groups Echo is not in", async () => {
    const sock = withGroups(makeSocket());
    await configureAntiLink({ sock, msg: ownerDm(".antilink #9 on"), args: ["#9", "on"], filePath: groupsFile });
    assert.match(sock.getLastMessage().content.text, /no group #9/);
    await configureAntiLink({ sock, msg: ownerDm(".antilink 12345678@g.us on"), args: ["12345678@g.us", "on"], filePath: groupsFile });
    assert.match(sock.getLastMessage().content.text, /not a member/);
    sock.groupFetchAllParticipating = async () => { throw new Error("offline"); };
    await configureAntiLink({ sock, msg: ownerDm(".antilink #1 on"), args: ["#1", "on"], filePath: groupsFile });
    assert.match(sock.getLastMessage().content.text, /Could not load/);
  });
});
