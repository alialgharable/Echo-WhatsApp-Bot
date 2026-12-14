const { describe, it, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { MockWASocket } = require("../mocks/mockSocket");
const welcome = require("../../commands/welcome");
const goodbye = require("../../commands/goodbye");
const setwelcome = require("../../commands/setwelcome");
const setgoodbye = require("../../commands/setgoodbye");
const {
  getGroupSettings,
  configureGroupMessage,
  handleParticipantUpdate,
  renderParticipantMessage
} = require("../../helper_commands/groupMessages");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "echo-group-messages-"));
const filePath = path.join(root, "data", "groups.json");
const GROUP_A = "group-a@g.us";
const GROUP_B = "group-b@g.us";

function makeContext(jid = GROUP_A, fromMe = true, args = []) {
  return {
    sock: new MockWASocket(),
    msg: { key: { remoteJid: jid, participant: "11111111111@s.whatsapp.net", fromMe, id: `cfg-${Math.random()}` } },
    args
  };
}

beforeEach(async () => {
  await fs.promises.rm(root, { recursive: true, force: true });
  await fs.promises.mkdir(root, { recursive: true });
});

after(async () => {
  await fs.promises.rm(root, { recursive: true, force: true });
});

describe("group welcome and goodbye configuration", () => {
  it("marks all four commands owner-only (group targets allowed from private chats)", () => {
    for (const command of [welcome, goodbye, setwelcome, setgoodbye]) {
      assert.strictEqual(command.ownerOnly, true);
      assert.ok(!command.groupOnly);
    }
  });

  it("allows the bot owner to enable and disable welcome messages", async () => {
    let ctx = makeContext(GROUP_A, true, ["on"]);
    await welcome.run({ ...ctx, filePath });
    assert.strictEqual((await getGroupSettings(GROUP_A, filePath)).welcome.enabled, true);

    ctx = makeContext(GROUP_A, true, ["off"]);
    await welcome.run({ ...ctx, filePath });
    assert.strictEqual((await getGroupSettings(GROUP_A, filePath)).welcome.enabled, false);
  });

  it("allows the bot owner to enable and disable goodbye messages", async () => {
    let ctx = makeContext(GROUP_A, true, ["on"]);
    await goodbye.run({ ...ctx, filePath });
    assert.strictEqual((await getGroupSettings(GROUP_A, filePath)).goodbye.enabled, true);

    ctx = makeContext(GROUP_A, true, ["off"]);
    await goodbye.run({ ...ctx, filePath });
    assert.strictEqual((await getGroupSettings(GROUP_A, filePath)).goodbye.enabled, false);
  });

  it("rejects non-owners, including group admins, and fails closed", async () => {
    const ctx = makeContext(GROUP_A, false, ["on"]);
    await configureGroupMessage({ ...ctx, feature: "welcome", mode: "toggle", filePath });
    assert.match(ctx.sock.getLastMessage().content.text, /bot owner/i);
    await assert.rejects(fs.promises.access(filePath));
  });

  it("asks which group when configured from a private chat without a target", async () => {
    const ctx = makeContext("11111111111@s.whatsapp.net", true, ["on"]);
    await configureGroupMessage({ ...ctx, feature: "welcome", mode: "toggle", filePath });
    assert.match(ctx.sock.getLastMessage().content.text, /say which group/i);
    await assert.rejects(fs.promises.access(filePath));
  });

  it("saves custom messages and keeps each group's settings independent", async () => {
    await setwelcome.run({ ...makeContext(GROUP_A, true, ["Hi", "@user", "at", "@group"]), filePath });
    await welcome.run({ ...makeContext(GROUP_A, true, ["on"]), filePath });
    await setgoodbye.run({ ...makeContext(GROUP_B, true, ["Bye", "@user"]), filePath });

    const a = await getGroupSettings(GROUP_A, filePath);
    const b = await getGroupSettings(GROUP_B, filePath);
    assert.deepStrictEqual(a.welcome, { enabled: true, message: "Hi @user at @group" });
    assert.deepStrictEqual(a.goodbye, { enabled: false, message: "Goodbye @user!" });
    assert.deepStrictEqual(b.welcome, { enabled: false, message: "Welcome @user to @group!" });
    assert.deepStrictEqual(b.goodbye, { enabled: false, message: "Bye @user" });
  });

  it("preserves concurrent field updates and safely recovers from malformed JSON", async () => {
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    await fs.promises.writeFile(filePath, "not json", "utf8");
    await Promise.all([
      configureGroupMessage({ ...makeContext(GROUP_A, true, ["on"]), feature: "welcome", mode: "toggle", filePath }),
      configureGroupMessage({ ...makeContext(GROUP_A, true, ["on"]), feature: "goodbye", mode: "toggle", filePath })
    ]);
    const settings = await getGroupSettings(GROUP_A, filePath);
    assert.strictEqual(settings.welcome.enabled, true);
    assert.strictEqual(settings.goodbye.enabled, true);
  });
});

describe("participant messages", () => {
  it("replaces both placeholders and emits a real mention JID", () => {
    assert.deepStrictEqual(renderParticipantMessage("Welcome @user to @group!", {
      participantId: "12345@s.whatsapp.net",
      groupName: "Echo Crew"
    }), {
      text: "Welcome @12345 to Echo Crew!",
      mentions: ["12345@s.whatsapp.net"]
    });
  });

  it("welcomes joins and says goodbye on removals", async () => {
    await configureGroupMessage({ ...makeContext(GROUP_A, true, ["on"]), feature: "welcome", mode: "toggle", filePath });
    await configureGroupMessage({ ...makeContext(GROUP_A, true, ["on"]), feature: "goodbye", mode: "toggle", filePath });
    await configureGroupMessage({ ...makeContext(GROUP_A, true, ["Hi", "@user", "from", "@group"]), feature: "welcome", mode: "message", filePath });
    await configureGroupMessage({ ...makeContext(GROUP_A, true, ["Bye", "@user"]), feature: "goodbye", mode: "message", filePath });

    const sock = new MockWASocket();
    sock.setGroupMetadata(GROUP_A, { subject: "Builders", participants: [] });
    await handleParticipantUpdate(sock, { id: GROUP_A, author: "admin@s.whatsapp.net", action: "add", participants: [{ id: "22222@s.whatsapp.net" }] }, { filePath });
    await handleParticipantUpdate(sock, { id: GROUP_A, author: "admin@s.whatsapp.net", action: "remove", participants: [{ id: "33333@s.whatsapp.net" }] }, { filePath });

    assert.strictEqual(sock.sentMessages[0].content.text, "Hi @22222 from Builders");
    assert.deepStrictEqual(sock.sentMessages[0].content.mentions, ["22222@s.whatsapp.net"]);
    assert.strictEqual(sock.sentMessages[1].content.text, "Bye @33333");
    assert.deepStrictEqual(sock.sentMessages[1].content.mentions, ["33333@s.whatsapp.net"]);
  });

  it("sends separate mention payloads for multiple participants", async () => {
    await configureGroupMessage({ ...makeContext(GROUP_A, true, ["on"]), feature: "welcome", mode: "toggle", filePath });
    const sock = new MockWASocket();
    await handleParticipantUpdate(sock, {
      id: GROUP_A,
      action: "add",
      participants: [{ id: "44444@s.whatsapp.net" }, { id: "55555@s.whatsapp.net" }]
    }, { filePath });
    assert.deepStrictEqual(sock.sentMessages.map(item => item.content.mentions), [
      ["44444@s.whatsapp.net"], ["55555@s.whatsapp.net"]
    ]);
  });

  it("handles missing metadata and skips participants without a usable JID", async () => {
    await configureGroupMessage({ ...makeContext(GROUP_A, true, ["on"]), feature: "welcome", mode: "toggle", filePath });
    const sock = new MockWASocket();
    sock.groupMetadata = async () => { throw new Error("metadata unavailable"); };
    await assert.doesNotReject(handleParticipantUpdate(sock, {
      id: GROUP_A,
      action: "add",
      participants: [{ id: "66666@s.whatsapp.net" }, {}]
    }, { filePath }));
    assert.strictEqual(sock.sentMessages.length, 1);
    assert.match(sock.sentMessages[0].content.text, /this group/);
    assert.deepStrictEqual(sock.sentMessages[0].content.mentions, ["66666@s.whatsapp.net"]);
  });

  it("suppresses duplicate participant events", async () => {
    await configureGroupMessage({ ...makeContext(GROUP_A, true, ["on"]), feature: "welcome", mode: "toggle", filePath });
    const sock = new MockWASocket();
    const update = { id: GROUP_A, action: "add", participants: [{ id: "77777@s.whatsapp.net" }] };
    await handleParticipantUpdate(sock, update, { filePath });
    await handleParticipantUpdate(sock, update, { filePath });
    assert.strictEqual(sock.sentMessages.length, 1);
  });

  it("does not crash when sending a participant message fails", async () => {
    await configureGroupMessage({ ...makeContext(GROUP_A, true, ["on"]), feature: "goodbye", mode: "toggle", filePath });
    const sock = new MockWASocket();
    sock.sendMessage = async () => { throw new Error("network failure"); };
    await assert.doesNotReject(handleParticipantUpdate(sock, {
      id: GROUP_A,
      action: "remove",
      participants: [{ id: "88888@s.whatsapp.net" }]
    }, { filePath }));
  });
});

describe("Phase 5 completion: private-chat targets, multi-line messages and .groups", () => {
  const groupsCmd = require("../../commands/groups");
  const G1 = "120363000000000011@g.us";
  const G2 = "120363000000000022@g.us";
  const DM = "11111111111@s.whatsapp.net";

  function ownerSock() {
    const sock = new MockWASocket();
    sock.groupFetchAllParticipating = async () => ({
      [G2]: { id: G2, subject: "Zeta friends", participants: [{}, {}, {}] },
      [G1]: { id: G1, subject: "alpha family", participants: [{}] },
    });
    return sock;
  }
  const msgWithText = (jid, text, fromMe = true) => ({
    key: { remoteJid: jid, fromMe, id: `m-${Math.random()}`, participant: fromMe ? undefined : "5555555555@s.whatsapp.net" },
    message: { conversation: text }
  });
  const argsOf = (text) => text.trim().split(/\s+/).slice(1);

  it(".groups lists Echo's groups by name, owner-only", async () => {
    assert.strictEqual(groupsCmd.ownerOnly, true);
    const sock = ownerSock();
    await groupsCmd.run({ sock, msg: msgWithText(DM, ".groups"), args: [] });
    const text = sock.getLastMessage().content.text;
    assert.match(text, /#1 {2}alpha family \(1 members\)/);
    assert.match(text, /#2 {2}Zeta friends \(3 members\)/);
  });

  it(".groups reports when the list cannot be loaded or is empty", async () => {
    const sock = new MockWASocket();
    sock.groupFetchAllParticipating = async () => { throw new Error("offline"); };
    await groupsCmd.run({ sock, msg: msgWithText(DM, ".groups"), args: [] });
    assert.match(sock.getLastMessage().content.text, /Could not load/);
    sock.groupFetchAllParticipating = async () => ({});
    await groupsCmd.run({ sock, msg: msgWithText(DM, ".groups"), args: [] });
    assert.match(sock.getLastMessage().content.text, /not in any groups/);
  });

  it("owner turns welcome on for a group from a private chat", async () => {
    const sock = ownerSock();
    const text = ".welcome #2 on";
    await welcome.run({ sock, msg: msgWithText(DM, text), args: argsOf(text), filePath });
    assert.match(sock.getLastMessage().content.text, /turned on for \*Zeta friends\*/);
    assert.strictEqual((await getGroupSettings(G2, filePath)).welcome.enabled, true);
    assert.strictEqual((await getGroupSettings(G1, filePath)).welcome.enabled, false);
  });

  it("setwelcome keeps line breaks and strips the group target from the message", async () => {
    const sock = ownerSock();
    const text = ".setwelcome #1 🎉 Welcome @user!\n\nWelcome to @group!\nEnjoy your stay.";
    await setwelcome.run({ sock, msg: msgWithText(DM, text), args: argsOf(text), filePath });
    assert.match(sock.getLastMessage().content.text, /saved for \*alpha family\*/);
    assert.strictEqual((await getGroupSettings(G1, filePath)).welcome.message, "🎉 Welcome @user!\n\nWelcome to @group!\nEnjoy your stay.");

    // inside a group, without a target, the raw text is used as-is
    const inGroup = ".setgoodbye 👋 @user left.\nWe'll miss you!";
    await setgoodbye.run({ sock, msg: msgWithText(G2, inGroup), args: argsOf(inGroup), filePath });
    assert.strictEqual((await getGroupSettings(G2, filePath)).goodbye.message, "👋 @user left.\nWe'll miss you!");
  });

  it("rejects messages over 1000 characters", async () => {
    const sock = ownerSock();
    const text = `.setwelcome ${"a".repeat(1001)}`;
    await setwelcome.run({ sock, msg: msgWithText(G1, text), args: argsOf(text), filePath });
    assert.match(sock.getLastMessage().content.text, /too long/);
  });

  it("a non-owner cannot use a group target either", async () => {
    const sock = ownerSock();
    const text = ".welcome #1 on";
    await welcome.run({ sock, msg: msgWithText(DM, text, false), args: argsOf(text), filePath });
    assert.match(sock.getLastMessage().content.text, /restricted to the bot owner/);
    assert.strictEqual((await getGroupSettings(G1, filePath)).welcome.enabled, false);
  });
});
