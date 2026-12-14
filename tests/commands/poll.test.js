const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { parsePollInput, _limits } = require("../../utils/poll");
const poll = require("../../commands/poll");
const pollmulti = require("../../commands/pollmulti");
const { MockWASocket } = require("../mocks/mockSocket");

function context(command, id = `poll-${Math.random()}`) {
  const msg = {
    key: { remoteJid: "1234567890@s.whatsapp.net", id, fromMe: false },
    message: { conversation: `${command} Should we meet? Yes, No` }
  };
  return { sock: new MockWASocket(), msg, args: ["Should", "we", "meet?", "Yes,", "No"] };
}

describe("native WhatsApp polls", () => {
  it("parses comma-separated options and trims whitespace", () => {
    assert.deepStrictEqual(parsePollInput("  What now?   Red  , Blue ,  Green  "), {
      question: "What now?",
      options: ["Red", "Blue", "Green"]
    });
  });

  it("accepts a comma after an unpunctuated question", () => {
    assert.deepStrictEqual(parsePollInput("Favorite color, Red, Blue"), {
      question: "Favorite color",
      options: ["Red", "Blue"]
    });
  });

  it("rejects missing question or options", () => {
    assert.ok(parsePollInput("? Yes, No").error);
    assert.ok(parsePollInput("Which one?").error);
    assert.ok(parsePollInput("Which one").error);
  });

  it("rejects empty options", () => {
    assert.ok(parsePollInput("Pick? Yes,,No").error);
    assert.ok(parsePollInput("Pick? Yes,   ").error);
  });

  it("rejects duplicate options without regard to case", () => {
    assert.match(parsePollInput("Pick? Yes, yes").error, /unique/i);
  });

  it("enforces the supported option count", () => {
    assert.ok(parsePollInput("Pick? Only one").error);
    const twelve = Array.from({ length: _limits.MAX_OPTIONS }, (_, i) => `Option ${i + 1}`).join(", ");
    assert.strictEqual(parsePollInput(`Pick? ${twelve}`).options.length, 12);
    const thirteen = `${twelve}, Option 13`;
    assert.match(parsePollInput(`Pick? ${thirteen}`).error, /2 to 12/);
  });

  it("enforces question and option character limits", () => {
    assert.match(parsePollInput(`${"q".repeat(_limits.MAX_QUESTION_LENGTH + 1)}? A, B`).error, /question.*long/i);
    assert.match(parsePollInput(`Pick? ${"x".repeat(_limits.MAX_OPTION_LENGTH + 1)}, B`).error, /option.*characters/i);
  });

  it("sends a native single-selection poll to a private chat", async () => {
    const ctx = context(".poll");
    await poll.run(ctx);
    const sent = ctx.sock.getLastMessage();
    assert.deepStrictEqual(sent.content.poll, {
      name: "Should we meet?",
      values: ["Yes", "No"],
      selectableCount: 1
    });
    assert.strictEqual(sent.jid, ctx.msg.key.remoteJid);
    assert.strictEqual(poll.ownerOnly, undefined);
    assert.strictEqual(poll.groupOnly, undefined);
  });

  it("sends a native multiple-selection poll", async () => {
    const ctx = context(".pollmulti");
    await pollmulti.run(ctx);
    assert.strictEqual(ctx.sock.getLastMessage().content.poll.selectableCount, 0);
    assert.strictEqual(pollmulti.ownerOnly, undefined);
    assert.strictEqual(pollmulti.groupOnly, undefined);
  });

  it("reports a WhatsApp send failure gracefully", async () => {
    const ctx = context(".poll");
    ctx.sock.sendMessage = async (jid, content) => {
      if (content.poll) throw new Error("network down");
      ctx.sock.sentMessages.push({ jid, content });
    };
    await assert.doesNotReject(poll.run(ctx));
    assert.match(ctx.sock.getLastMessage().content.text, /could not send/i);
  });

  it("does not resend when the same message event is delivered twice", async () => {
    const ctx = context(".poll", "duplicate-event-fixed-id");
    await poll.run(ctx);
    await poll.run(ctx);
    assert.strictEqual(ctx.sock.getAllMessages().filter(message => message.content.poll).length, 1);
  });
});
