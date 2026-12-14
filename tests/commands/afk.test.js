const { describe, it, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { MockWASocket } = require("../mocks/mockSocket");
const config = require("../../config");
const { isOwner, isPrimaryOwner } = require("../../helper_commands/owners");
const afk = require("../../commands/afk");
const afklist = require("../../commands/afklist");
const afkadd = require("../../commands/afkadd");
const afkselect = require("../../commands/afkselect");
const {
  DEFAULT_REASON,
  setAfkStatus,
  getAfkStatus,
  clearAfkStatus,
  listAfkStatuses,
  normalizeJid,
  getOwnerAfkSettings,
  addOwnerAfkMessage,
  selectOwnerAfkMessage
} = require("../../helper_commands/afkStore");
const {
  processAfkMessage,
  resetNotificationCooldowns,
  formatElapsed
} = require("../../utils/afk");
const handleIncomingMessage = require("../../handlers/handleIncomingMessage");
const handleMessageBatch = require("../../handlers/handleMessageBatch");
const handleMessage = require("../../handlers/handleMessage");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "echo-afk-tests-"));
const filePath = path.join(root, "data", "afk.json");
const messagesFilePath = path.join(root, "data", "afk-messages.json");
const GROUP = "test-group@g.us";
const OWNER_ONE = "96170123456@s.whatsapp.net";
const OWNER_TWO = "447911123456@s.whatsapp.net";
const OWNER_THREE = "12025550123@s.whatsapp.net";
const NON_OWNER = "15551234567@s.whatsapp.net";
const originalOwners = [...config.owners];

function message({ sender = OWNER_ONE, chat = GROUP, text = "hello", mentions, id = `msg-${Math.random()}`, fromMe = false } = {}) {
  const content = { extendedTextMessage: { text, contextInfo: {} } };
  if (mentions) content.extendedTextMessage.contextInfo.mentionedJid = mentions;
  return {
    key: { remoteJid: chat, participant: chat.endsWith("@g.us") ? sender : undefined, fromMe, id },
    message: content
  };
}

function privateMessage(sender, id = `private-${Math.random()}`, text = "hello") {
  return {
    key: { remoteJid: sender, id, fromMe: false },
    message: { conversation: text }
  };
}

function commandContext(sender, args, chat = GROUP) {
  return {
    sock: new MockWASocket(),
    msg: {
      key: { remoteJid: chat, participant: chat.endsWith("@g.us") ? sender : undefined, fromMe: false, id: `cmd-${Math.random()}` },
      message: { conversation: ".afk" }
    },
    args,
    filePath,
    messagesFilePath
  };
}

function textCommandContext(sender, text, chat = GROUP) {
  const context = commandContext(sender, [], chat);
  context.msg.message = { conversation: text };
  return context;
}

beforeEach(async () => {
  config.owners.splice(0, config.owners.length, "96170123456", "447911123456", "12025550123");
  resetNotificationCooldowns();
  await fs.promises.rm(root, { recursive: true, force: true });
  await fs.promises.mkdir(root, { recursive: true });
});

after(async () => {
  config.owners.splice(0, config.owners.length, ...originalOwners);
  await fs.promises.rm(root, { recursive: true, force: true });
});

describe("AFK commands and persistence", () => {
  it("sets AFK with the default reason", async () => {
    const ctx = commandContext("11111@s.whatsapp.net", []);
    await afk.run(ctx);
    const status = await getAfkStatus("11111@s.whatsapp.net", filePath);
    assert.strictEqual(status.reason, DEFAULT_REASON);
    assert.strictEqual(status.jid, "11111@s.whatsapp.net");
    assert.ok(Number.isFinite(status.timestamp));
  });

  it("sets AFK with a supplied reason", async () => {
    await afk.run(commandContext("11111@s.whatsapp.net", ["at", "lunch"]));
    assert.strictEqual((await getAfkStatus("11111@s.whatsapp.net", filePath)).reason, "at lunch");
  });

  it("updates an existing status and timestamp", async () => {
    await setAfkStatus("11111@s.whatsapp.net", "first", filePath, 1000);
    await afk.run(commandContext("11111@s.whatsapp.net", ["second"]));
    const status = await getAfkStatus("11111@s.whatsapp.net", filePath);
    assert.strictEqual(status.reason, "second");
    assert.ok(status.timestamp > 1000);
  });

  it("clears only the command sender's own status", async () => {
    await setAfkStatus(OWNER_ONE, "away", filePath);
    await afk.run(commandContext(OWNER_TWO, ["off"]));
    assert.ok(await getAfkStatus(OWNER_ONE, filePath));
    await afk.run(commandContext(OWNER_ONE, ["off"]));
    assert.strictEqual(await getAfkStatus(OWNER_ONE, filePath), null);
  });

  it("lists only the requesting owner's numbered saved messages", async () => {
    const empty = textCommandContext(OWNER_ONE, ".afklist");
    await afklist.run({ ...empty, messagesFilePath });
    assert.match(empty.sock.getLastMessage().content.text, /no saved AFK messages/i);
    assert.match(empty.sock.getLastMessage().content.text, /\.afkadd/);

    await addOwnerAfkMessage(OWNER_ONE, "sleeping, call if urgent", messagesFilePath);
    await addOwnerAfkMessage(OWNER_TWO, "in a meeting", messagesFilePath);
    const listed = textCommandContext(OWNER_ONE, ".afklist");
    await afklist.run({ ...listed, messagesFilePath });
    assert.match(listed.sock.getLastMessage().content.text, /1\. sleeping, call if urgent/);
    assert.doesNotMatch(listed.sock.getLastMessage().content.text, /in a meeting/);
  });

  it("normalizes device JIDs while preserving the WhatsApp user domain", async () => {
    assert.strictEqual(normalizeJid("11111:7@s.whatsapp.net"), "11111@s.whatsapp.net");
    assert.strictEqual(normalizeJid("99999:2@lid"), "99999@lid");
    assert.strictEqual(normalizeJid("group@g.us"), null);
    await setAfkStatus("11111:7@s.whatsapp.net", "away", filePath);
    assert.ok(await getAfkStatus("11111@s.whatsapp.net", filePath));
  });

  it("marks every AFK command owner-only and available in private chats", () => {
    for (const command of [afk, afklist, afkadd, afkselect]) {
      assert.strictEqual(command.ownerOnly, true, command.name);
      assert.strictEqual(command.primaryOwnerOnly, true, command.name);
      assert.strictEqual(command.groupOnly, undefined, command.name);
    }
  });

  it("preserves the full custom message, rejects empty text and case-insensitive duplicates", async () => {
    const added = textCommandContext(OWNER_ONE, ".afkadd sleeping, call if urgent");
    await afkadd.run({ ...added, messagesFilePath });
    assert.match(added.sock.getLastMessage().content.text, /message 1 saved/i);
    assert.deepStrictEqual((await getOwnerAfkSettings(OWNER_ONE, messagesFilePath)).messages, ["sleeping, call if urgent"]);

    const empty = textCommandContext(OWNER_ONE, ".afkadd   ");
    await afkadd.run({ ...empty, args: [], messagesFilePath });
    assert.match(empty.sock.getLastMessage().content.text, /usage/i);

    const duplicate = textCommandContext(OWNER_ONE, ".afkadd SLEEPING, CALL IF URGENT");
    await afkadd.run({ ...duplicate, messagesFilePath });
    assert.match(duplicate.sock.getLastMessage().content.text, /already saved/i);
    assert.strictEqual((await getOwnerAfkSettings(OWNER_ONE, messagesFilePath)).messages.length, 1);
  });

  it("keeps message lists and selected numbers separate for two owners", async () => {
    await addOwnerAfkMessage(OWNER_ONE, "one's message", messagesFilePath);
    await addOwnerAfkMessage(OWNER_TWO, "two's message", messagesFilePath);
    const own = await getOwnerAfkSettings(OWNER_ONE, messagesFilePath);
    const other = await getOwnerAfkSettings(OWNER_TWO, messagesFilePath);
    assert.deepStrictEqual(own.messages, ["one's message"]);
    assert.deepStrictEqual(other.messages, ["two's message"]);
    await afkselect.run({ ...textCommandContext(OWNER_ONE, ".afk1"), selection: "1", filePath, messagesFilePath });
    assert.strictEqual((await getOwnerAfkSettings(OWNER_ONE, messagesFilePath)).selected, 1);
    assert.strictEqual((await getOwnerAfkSettings(OWNER_TWO, messagesFilePath)).selected, null);
  });

  it("activates selected messages, rejects missing numbers, and uses the last selection for .afk", async () => {
    await addOwnerAfkMessage(OWNER_ONE, "sleeping, call if urgent", messagesFilePath);
    const invalid = textCommandContext(OWNER_ONE, ".afk2");
    await afkselect.run({ ...invalid, selection: "2", filePath, messagesFilePath });
    assert.match(invalid.sock.getLastMessage().content.text, /does not exist/i);
    assert.strictEqual(await getAfkStatus(OWNER_ONE, filePath), null);

    const selected = textCommandContext(OWNER_ONE, ".afk1");
    await afkselect.run({ ...selected, selection: "1", filePath, messagesFilePath });
    assert.strictEqual((await getAfkStatus(OWNER_ONE, filePath)).reason, "sleeping, call if urgent");
    assert.match(selected.sock.getLastMessage().content.text, /message 1/);

    await clearAfkStatus(OWNER_ONE, filePath);
    await afk.run({ ...textCommandContext(OWNER_ONE, ".afk"), args: [], filePath, messagesFilePath });
    assert.strictEqual((await getAfkStatus(OWNER_ONE, filePath)).reason, "sleeping, call if urgent");
  });

  it("rejects every AFK command for non-owners through the shared isOwner gate", async () => {
    await setAfkStatus(OWNER_ONE, "owner remains away", filePath);
    const commands = [".afk", ".afk off", ".afkadd secret", ".afklist", ".afk1"];
    for (const text of commands) {
      const ctx = textCommandContext("123456789@s.whatsapp.net", text);
      await handleMessage(ctx.sock, ctx.msg, { filePath, messagesFilePath });
      assert.match(ctx.sock.getLastMessage().content.text, /primary owner/i, text);
    }
    assert.strictEqual((await getAfkStatus(OWNER_ONE, filePath)).reason, "owner remains away");
    assert.deepStrictEqual(await getAfkStatus("123456789@s.whatsapp.net", filePath), null);
    assert.deepStrictEqual(await getOwnerAfkSettings("123456789@s.whatsapp.net", messagesFilePath), { messages: [], selected: null });
  });

  it("allows the primary owner but denies secondary owners and group admins", async () => {
    const owner = textCommandContext(OWNER_ONE, ".afkadd primary message");
    await handleMessage(owner.sock, owner.msg, { filePath, messagesFilePath });
    assert.match(owner.sock.getLastMessage().content.text, /saved/i);

    const secondary = textCommandContext(OWNER_TWO, ".afkadd secondary message");
    await handleMessage(secondary.sock, secondary.msg, { filePath, messagesFilePath });
    assert.match(secondary.sock.getLastMessage().content.text, /primary owner/i);
    assert.deepStrictEqual((await getOwnerAfkSettings(OWNER_TWO, messagesFilePath)).messages, []);

    const admin = textCommandContext("123456789@s.whatsapp.net", ".afkadd admin message");
    admin.sock.groupMetadata = async () => ({ participants: [{ id: "123456789@s.whatsapp.net", admin: "admin" }] });
    await handleMessage(admin.sock, admin.msg, { filePath, messagesFilePath });
    assert.match(admin.sock.getLastMessage().content.text, /primary owner/i);
    assert.deepStrictEqual((await getOwnerAfkSettings("123456789@s.whatsapp.net", messagesFilePath)).messages, []);
  });

  it("keeps the general owner permission unchanged for secondary owners", async () => {
    const secondary = textCommandContext(OWNER_TWO, ".ping");
    assert.strictEqual(await isOwner(secondary.sock, secondary.msg), true);
    assert.strictEqual(await isPrimaryOwner(secondary.sock, secondary.msg), false);
    const primary = textCommandContext(OWNER_ONE, ".ping");
    assert.strictEqual(await isPrimaryOwner(primary.sock, primary.msg), true);

    const selfSock = new MockWASocket();
    selfSock.user = { id: OWNER_ONE };
    assert.strictEqual(await isPrimaryOwner(selfSock, {
      key: { remoteJid: OWNER_TWO, fromMe: true }
    }), true);
  });

  it("denies every AFK command to another configured owner without changing AFK data", async () => {
    await addOwnerAfkMessage(OWNER_ONE, "primary private status", messagesFilePath);
    await selectOwnerAfkMessage(OWNER_ONE, 1, messagesFilePath);
    await setAfkStatus(OWNER_ONE, "primary remains AFK", filePath);
    const commands = [".afk", ".afk off", ".afkadd denied", ".afklist", ".afk1", ".afk2"];
    for (const text of commands) {
      const ctx = textCommandContext(OWNER_TWO, text);
      await handleMessage(ctx.sock, ctx.msg, { filePath, messagesFilePath });
      assert.match(ctx.sock.getLastMessage().content.text, /primary owner/i, text);
    }
    assert.strictEqual((await getAfkStatus(OWNER_ONE, filePath)).reason, "primary remains AFK");
    assert.deepStrictEqual((await getOwnerAfkSettings(OWNER_TWO, messagesFilePath)).messages, []);
  });

  it("routes an owner's numbered command through the normal message handler", async () => {
    const add = textCommandContext(OWNER_ONE, ".afkadd custom owner reply");
    await handleMessage(add.sock, add.msg, { filePath, messagesFilePath });
    const list = textCommandContext(OWNER_ONE, ".afklist");
    await handleMessage(list.sock, list.msg, { filePath, messagesFilePath });
    assert.match(list.sock.getLastMessage().content.text, /custom owner reply/);

    const activate = textCommandContext(OWNER_ONE, ".afk1");
    await handleMessage(activate.sock, activate.msg, { filePath, messagesFilePath });
    assert.strictEqual((await getAfkStatus(OWNER_ONE, filePath)).reason, "custom owner reply");
    assert.match(activate.sock.getLastMessage().content.text, /message 1/);

    const activateCurrent = textCommandContext(OWNER_ONE, ".afk");
    await handleMessage(activateCurrent.sock, activateCurrent.msg, { filePath, messagesFilePath });
    assert.strictEqual((await getAfkStatus(OWNER_ONE, filePath)).reason, "custom owner reply");

    const deactivate = textCommandContext(OWNER_ONE, ".afk off");
    await handleMessage(deactivate.sock, deactivate.msg, { filePath, messagesFilePath });
    assert.strictEqual(await getAfkStatus(OWNER_ONE, filePath), null);
  });

  it("persists AFK records in JSON and recovers safely from malformed JSON", async () => {
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    await fs.promises.writeFile(filePath, "{broken", "utf8");
    assert.deepStrictEqual(await listAfkStatuses(filePath), []);
    await setAfkStatus("11111@s.whatsapp.net", "persisted", filePath);
    const raw = JSON.parse(await fs.promises.readFile(filePath, "utf8"));
    assert.strictEqual(raw["11111@s.whatsapp.net"].reason, "persisted");
  });

  it("serializes concurrent changes without losing records", async () => {
    await Promise.all(Array.from({ length: 25 }, (_, index) =>
      setAfkStatus(`${10000 + index}@s.whatsapp.net`, `reason ${index}`, filePath)
    ));
    assert.strictEqual((await listAfkStatuses(filePath)).length, 25);
    await Promise.all(Array.from({ length: 25 }, (_, index) =>
      clearAfkStatus(`${10000 + index}@s.whatsapp.net`, filePath)
    ));
    assert.deepStrictEqual(await listAfkStatuses(filePath), []);
  });

  it("persists owner settings and serializes concurrent additions without cross-owner overwrite", async () => {
    await Promise.all([
      addOwnerAfkMessage(OWNER_ONE, "one A", messagesFilePath),
      addOwnerAfkMessage(OWNER_ONE, "one B", messagesFilePath),
      addOwnerAfkMessage(OWNER_TWO, "two A", messagesFilePath),
      addOwnerAfkMessage(OWNER_TWO, "two B", messagesFilePath)
    ]);
    const stored = JSON.parse(await fs.promises.readFile(messagesFilePath, "utf8"));
    assert.deepStrictEqual(stored[OWNER_ONE].messages, ["one A", "one B"]);
    assert.deepStrictEqual(stored[OWNER_TWO].messages, ["two A", "two B"]);
    assert.strictEqual((await getOwnerAfkSettings(OWNER_ONE, messagesFilePath)).selected, null);
  });

  it("keeps AFK status active across normal messages and groups", async () => {
    await setAfkStatus(OWNER_ONE, "away", filePath);
    const sock = new MockWASocket();
    await processAfkMessage(sock, message({ sender: OWNER_ONE, chat: "other-group@g.us" }), { filePath });
    assert.ok(await getAfkStatus(OWNER_ONE, filePath));
  });

  it("does not clear either owner's status when an owner sends a normal message", async () => {
    await setAfkStatus(OWNER_ONE, "one is away", filePath);
    await setAfkStatus(OWNER_TWO, "two is away", filePath);
    await processAfkMessage(new MockWASocket(), message({ sender: OWNER_TWO }), { filePath });
    assert.ok(await getAfkStatus(OWNER_ONE, filePath));
    assert.ok(await getAfkStatus(OWNER_TWO, filePath));
  });

  it("resolves LID sender and mention aliases to the same phone JID when mapped", async () => {
    await setAfkStatus(OWNER_ONE, "away", filePath);
    const sock = new MockWASocket();
    sock.signalRepository.lidMapping.getPNForLID = async () => OWNER_ONE;
    await processAfkMessage(sock, message({ sender: "11111@lid" }), { filePath });
    assert.ok(await getAfkStatus(OWNER_ONE, filePath));
  });
});

describe("AFK message processing", () => {
  it("keeps AFK active after normal group and private messages", async () => {
    await setAfkStatus(OWNER_ONE, "back soon", filePath);
    await processAfkMessage(new MockWASocket(), message({ sender: OWNER_ONE }), { filePath });
    assert.ok(await getAfkStatus(OWNER_ONE, filePath));

    const sock = new MockWASocket();
    sock.user = { id: OWNER_TWO };
    await processAfkMessage(sock, privateMessage(OWNER_ONE), { filePath });
    assert.ok(await getAfkStatus(OWNER_ONE, filePath));
  });

  it("does not clear on commands or messages sent by the bot", async () => {
    await setAfkStatus(OWNER_ONE, "still away", filePath);
    const sock = new MockWASocket();
    await processAfkMessage(sock, message({ sender: OWNER_ONE, text: ".ping" }), { filePath });
    await processAfkMessage(sock, {
      key: { remoteJid: GROUP, fromMe: true, id: "bot-message" },
      message: { conversation: "bot output" }
    }, { filePath });
    assert.ok(await getAfkStatus(OWNER_ONE, filePath));
  });

  it("does not clear AFK when the owner sends a command", async () => {
    await setAfkStatus(OWNER_ONE, "still away", filePath);
    await processAfkMessage(new MockWASocket(), message({ sender: OWNER_ONE, text: ".afklist" }), { filePath });
    assert.ok(await getAfkStatus(OWNER_ONE, filePath));
  });

  it("does not clear a mentioned user's AFK status", async () => {
    await setAfkStatus(OWNER_TWO, "away", filePath);
    await processAfkMessage(new MockWASocket(), message({
      sender: OWNER_ONE,
      mentions: [OWNER_TWO]
    }), { filePath });
    assert.ok(await getAfkStatus(OWNER_TWO, filePath));
  });

  it("replies to a group mention quoting that message with the owner's AFK message", async () => {
    await setAfkStatus(OWNER_ONE, "at lunch, call if urgent", filePath);
    const sock = new MockWASocket();
    const incoming = message({ sender: OWNER_TWO, mentions: [OWNER_ONE] });
    await processAfkMessage(sock, incoming, { filePath });
    const sent = sock.getLastMessage();
    assert.strictEqual(sent.content.text, "at lunch, call if urgent");
    assert.strictEqual(sent.options.quoted, incoming);
  });

  it("uses the selected owner's custom message when someone mentions them", async () => {
    await addOwnerAfkMessage(OWNER_ONE, "sleeping, call if urgent", messagesFilePath);
    const selection = await selectOwnerAfkMessage(OWNER_ONE, 1, messagesFilePath);
    await setAfkStatus(OWNER_ONE, selection.message, filePath);
    const sock = new MockWASocket();
    const incoming = message({ sender: OWNER_TWO, mentions: [OWNER_ONE] });
    await processAfkMessage(sock, incoming, { filePath });
    assert.strictEqual(sock.getLastMessage().content.text, "sleeping, call if urgent");
    assert.strictEqual(sock.getLastMessage().options.quoted, incoming);
  });

  it("does not reply for a legacy AFK record belonging to a non-owner", async () => {
    await setAfkStatus(OWNER_ONE, "primary owner status", filePath);
    const raw = JSON.parse(await fs.promises.readFile(filePath, "utf8"));
    const legacyRecord = { jid: NON_OWNER, reason: "legacy non-owner status", timestamp: 1234 };
    raw[NON_OWNER] = legacyRecord;
    await fs.promises.writeFile(filePath, JSON.stringify(raw), "utf8");
    const sock = new MockWASocket();
    await processAfkMessage(sock, message({ sender: OWNER_TWO, mentions: [NON_OWNER, OWNER_ONE] }), { filePath });
    assert.strictEqual(sock.sentMessages.length, 1);
    assert.strictEqual(sock.getLastMessage().content.text, "primary owner status");
    assert.strictEqual((await getAfkStatus(NON_OWNER, filePath)).reason, "legacy non-owner status");
    const after = JSON.parse(await fs.promises.readFile(filePath, "utf8"));
    assert.deepStrictEqual(after[NON_OWNER], legacyRecord);
  });

  it("replies once per private sender and AFK owner session", async () => {
    await setAfkStatus(OWNER_ONE, "Owner one is away", filePath);
    const sock = new MockWASocket();
    sock.user = { id: OWNER_ONE };

    await processAfkMessage(sock, privateMessage(NON_OWNER, "private-one"), { filePath });
    await processAfkMessage(sock, privateMessage(NON_OWNER, "private-two"), { filePath });
    assert.strictEqual(sock.sentMessages.length, 1);
    assert.strictEqual(sock.getLastMessage().content.text, "Owner one is away");
    assert.strictEqual(sock.getLastMessage().options.quoted.key.id, "private-one");

    await processAfkMessage(sock, privateMessage("15557654321@s.whatsapp.net", "private-other-sender"), { filePath });
    assert.strictEqual(sock.sentMessages.length, 2);
  });

  it("does not activate AFK replies for a secondary owner's legacy status", async () => {
    await setAfkStatus(OWNER_ONE, "first owner", filePath);
    await setAfkStatus(OWNER_TWO, "second owner", filePath);
    const sender = "15557654321@s.whatsapp.net";
    const primarySocket = new MockWASocket();
    primarySocket.user = { id: OWNER_ONE };
    const secondarySocket = new MockWASocket();
    secondarySocket.user = { id: OWNER_TWO };
    await processAfkMessage(primarySocket, privateMessage(sender, "to-primary"), { filePath });
    await processAfkMessage(secondarySocket, privateMessage(sender, "to-secondary"), { filePath });
    assert.strictEqual(primarySocket.sentMessages.length, 1);
    assert.strictEqual(secondarySocket.sentMessages.length, 0);
    assert.strictEqual(primarySocket.getLastMessage().content.text, "first owner");
  });

  it("persists private sender claims across a new socket instance", async () => {
    await setAfkStatus(OWNER_ONE, "persistent AFK", filePath);
    const sender = "15557654321@s.whatsapp.net";
    const beforeRestart = new MockWASocket();
    beforeRestart.user = { id: OWNER_ONE };
    await processAfkMessage(beforeRestart, privateMessage(sender, "before-restart"), { filePath });

    const afterRestart = new MockWASocket();
    afterRestart.user = { id: OWNER_ONE };
    await processAfkMessage(afterRestart, privateMessage(sender, "after-restart"), { filePath });
    assert.strictEqual(beforeRestart.sentMessages.length, 1);
    assert.strictEqual(afterRestart.sentMessages.length, 0);
  });

  it("starts a new private reply session after manual deactivation and reactivation", async () => {
    await setAfkStatus(OWNER_ONE, "first session", filePath);
    const sock = new MockWASocket();
    sock.user = { id: OWNER_ONE };
    const sender = "15557654321@s.whatsapp.net";
    await processAfkMessage(sock, privateMessage(sender, "session-one"), { filePath });

    await afk.run(commandContext(OWNER_ONE, ["off"]));
    await setAfkStatus(OWNER_ONE, "second session", filePath);
    await processAfkMessage(sock, privateMessage(sender, "session-two"), { filePath });
    assert.strictEqual(sock.sentMessages.length, 2);
    assert.strictEqual(sock.sentMessages[1].content.text, "second session");
  });

  it("replies to each distinct group mention message but deduplicates redelivery", async () => {
    await setAfkStatus(OWNER_ONE, "group AFK reply", filePath);
    const sock = new MockWASocket();
    const first = message({ id: "group-mention-one", sender: OWNER_TWO, mentions: [OWNER_ONE] });
    const second = message({ id: "group-mention-two", sender: OWNER_TWO, mentions: [OWNER_ONE] });
    await processAfkMessage(sock, first, { filePath });
    await processAfkMessage(sock, first, { filePath });
    await processAfkMessage(sock, second, { filePath });
    const sameIdOtherGroup = message({ chat: "another-group@g.us", id: "group-mention-one", sender: OWNER_TWO, mentions: [OWNER_ONE] });
    await processAfkMessage(sock, sameIdOtherGroup, { filePath });
    assert.strictEqual(sock.sentMessages.length, 3);
    assert.strictEqual(sock.sentMessages[0].options.quoted, first);
    assert.strictEqual(sock.sentMessages[1].options.quoted, second);
    assert.strictEqual(sock.sentMessages[2].options.quoted, sameIdOtherGroup);
  });

  it("does not reply to ordinary group messages without AFK mentions", async () => {
    await setAfkStatus(OWNER_TWO, "away", filePath);
    const sock = new MockWASocket();
    await processAfkMessage(sock, message({ sender: OWNER_ONE, id: "no-mention" }), { filePath });
    assert.strictEqual(sock.sentMessages.length, 0);
  });

  it("matches configured owner phone JIDs after normalizing device suffixes", async () => {
    await setAfkStatus("96170123456:8@s.whatsapp.net", "normalized owner message", filePath);
    const sock = new MockWASocket();
    await processAfkMessage(sock, message({
      sender: OWNER_TWO,
      mentions: ["96170123456:3@s.whatsapp.net"]
    }), { filePath });
    assert.strictEqual(sock.getLastMessage().content.text, "normalized owner message");
  });

  it("matches configured owner LIDs to phone-number status records", async () => {
    await setAfkStatus(OWNER_ONE, "LID mapped owner", filePath);
    const sock = new MockWASocket();
    sock.signalRepository.lidMapping.getPNForLID = async () => OWNER_ONE;
    await processAfkMessage(sock, message({ sender: OWNER_TWO, mentions: ["883322@lid"] }), { filePath });
    assert.strictEqual(sock.getLastMessage().content.text, "LID mapped owner");
  });

  it("fails safely when owner LID resolution is unavailable", async () => {
    await setAfkStatus(OWNER_ONE, "owner message", filePath);
    const sock = new MockWASocket();
    sock.signalRepository.lidMapping.getPNForLID = async () => { throw new Error("mapping unavailable"); };
    await processAfkMessage(sock, message({ sender: OWNER_TWO, mentions: ["883322@lid"] }), { filePath });
    assert.strictEqual(sock.sentMessages.length, 0);
  });

  it("reports activation write failures without claiming AFK was enabled", async () => {
    await addOwnerAfkMessage(OWNER_ONE, "saved response", messagesFilePath);
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    await fs.promises.writeFile(filePath, "{}", "utf8");

    const originalRename = fs.promises.rename;
    const originalConsoleError = console.error;
    const errors = [];
    console.error = (...values) => errors.push(values.join(" "));
    fs.promises.rename = async (source, destination) => {
      if (destination === path.resolve(filePath)) throw new Error("simulated status write failure");
      return originalRename.call(fs.promises, source, destination);
    };

    const ctx = textCommandContext(OWNER_ONE, ".afk1");
    try {
      await afkselect.run({ ...ctx, selection: "1", filePath, messagesFilePath });
    } finally {
      fs.promises.rename = originalRename;
      console.error = originalConsoleError;
    }

    const response = ctx.sock.getLastMessage().content.text;
    assert.match(response, /remains selected, but I could not activate AFK/i);
    assert.doesNotMatch(response, /now marked AFK/i);
    assert.strictEqual((await getOwnerAfkSettings(OWNER_ONE, messagesFilePath)).selected, 1);
    assert.strictEqual(await getAfkStatus(OWNER_ONE, filePath), null);
    assert.ok(errors.some(line => line.includes("simulated status write failure")));
  });

  it("replies separately for multiple AFK owners mentioned in one message", async () => {
    await setAfkStatus(OWNER_ONE, "lunch", filePath);
    await setAfkStatus(OWNER_TWO, "secondary commuting", filePath);
    await setAfkStatus(OWNER_THREE, "secondary unavailable", filePath);
    const sock = new MockWASocket();
    await processAfkMessage(sock, message({ sender: OWNER_TWO, mentions: [OWNER_ONE, OWNER_THREE] }), { filePath });
    assert.strictEqual(sock.sentMessages.length, 1);
    assert.deepStrictEqual(sock.sentMessages.map(item => item.content.text), ["lunch"]);
  });

  it("does not reply to bot-generated messages", async () => {
    await setAfkStatus(OWNER_ONE, "away", filePath);
    const sock = new MockWASocket();
    await processAfkMessage(sock, {
      key: { remoteJid: GROUP, id: "bot-afk-mention", fromMe: true },
      message: { extendedTextMessage: { text: "@owner", contextInfo: { mentionedJid: [OWNER_ONE] } } }
    }, { filePath });
    assert.strictEqual(sock.sentMessages.length, 0);
    assert.ok(await getAfkStatus(OWNER_ONE, filePath));
  });

  it("deduplicates messages and processes every item in a notify batch", async () => {
    const sock = new MockWASocket();
    const seen = [];
    const processIncoming = async (currentSock, msg) => handleIncomingMessage(currentSock, msg, {
      afkFilePath: filePath,
      commandHandler: async (_innerSock, innerMsg) => seen.push(innerMsg.key.id)
    });
    const one = message({ id: "batch-1" });
    const two = message({ id: "batch-2" });
    const story = { key: { remoteJid: "status@broadcast" }, message: { conversation: "story" } };
    const statuses = [];
    await handleMessageBatch(sock, { type: "notify", messages: [story, one, two, one] }, {
      addStatus: msg => statuses.push(msg),
      log: () => {},
      error: () => {},
      handleIncomingMessage: processIncoming
    });
    assert.strictEqual(statuses.length, 1);
    assert.deepStrictEqual(seen, ["batch-1", "batch-2"]);
  });

  it("runs each incoming message only once across redelivered batches", async () => {
    const sock = new MockWASocket();
    const commandCalls = [];
    const customCommandHandler = async (_sock, msg) => commandCalls.push(msg.key.id);
    const incoming = message({ id: "dedupe-msg", text: "normal text" });
    await handleIncomingMessage(sock, incoming, { afkFilePath: filePath, commandHandler: customCommandHandler });
    await handleIncomingMessage(sock, incoming, { afkFilePath: filePath, commandHandler: customCommandHandler });
    assert.deepStrictEqual(commandCalls, ["dedupe-msg"]);
  });

  it("formats elapsed durations safely", () => {
    assert.strictEqual(formatElapsed(1000, 1000), "0s");
    assert.strictEqual(formatElapsed(1000, 3_661_000), "1h 1m 0s");
    assert.strictEqual(formatElapsed(2000, 1000), "0s");
  });
});
