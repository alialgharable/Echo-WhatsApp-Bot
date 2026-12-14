/**
 * Mock WhatsApp Socket for Echo WhatsApp Bot Testing
 * 
 * This mock implements the WhatsApp socket methods used by the bot commands.
 * It tracks all outgoing messages for verification in tests.
 */

const EventEmitter = require('events');

/**
 * Mock signal repository for LID to phone number mapping
 */
class MockSignalRepository {
  constructor() {
    this.lidMapping = {
      getPNForLID: async (lid) => {
        // Default mock: return the LID as a phone number for testing
        // Can be overridden per test
        if (this._customGetPN) {
          return this._customGetPN(lid);
        }
        return lid.replace(/[^0-9]/g, '') + '@s.whatsapp.net';
      }
    };
  }

  setCustomGetPN(fn) {
    this._customGetPN = fn;
  }
}

/**
 * Mock WhatsApp Socket
 */
class MockWASocket extends EventEmitter {
  constructor() {
    super();
    this.sentMessages = [];
    // Reactions are recorded separately from chat messages: they do not add
    // messages to the chat (WhatsApp replaces the previous reaction).
    this.reactions = [];
    this.signalRepository = new MockSignalRepository();
    this.logger = {
      info: () => {},
      warn: () => {},
      error: () => {},
      debug: () => {}
    };
    this.updateMediaMessage = async () => {};
    this.ev = new EventEmitter();
    
    // Track group metadata for testing
    this._groupMetadata = new Map();
    
    // Track profile picture URLs
    this._profilePictures = new Map();
    
    // Track status messages
    this._statuses = new Map();
  }

  /**
   * Reset the mock socket state (call before each test)
   */
  reset() {
    this.sentMessages = [];
    this.reactions = [];
    this._groupMetadata.clear();
    this._profilePictures.clear();
    this._statuses.clear();
  }

  /**
   * Set group metadata for testing
   * @param {string} jid - Group JID
   * @param {object} metadata - Group metadata
   */
  setGroupMetadata(jid, metadata) {
    this._groupMetadata.set(jid, metadata);
  }

  /**
   * Set profile picture URL for testing
   * @param {string} jid - User JID
   * @param {string} url - Profile picture URL
   */
  setProfilePictureUrl(jid, url) {
    this._profilePictures.set(jid, url);
  }

  /**
   * Set status messages for testing
   * @param {string} jid - User JID
   * @param {Array} statuses - Status messages
   */
  setStatuses(jid, statuses) {
    this._statuses.set(jid, statuses);
  }

  /**
   * Mock implementation of sendMessage
   * Records all sent messages for verification
   */
  async sendMessage(jid, content, options = {}) {
    if (content && content.react) {
      this.reactions.push({ jid, emoji: content.react.text, key: content.react.key, timestamp: Date.now() });
      return { id: `mock-react-${Date.now()}` };
    }
    const message = {
      jid,
      content,
      options,
      timestamp: Date.now()
    };
    this.sentMessages.push(message);
    return { id: `mock-${Date.now()}` };
  }

  /**
   * Reaction emojis sent so far, in order (e.g. ["⏳", "✅"])
   */
  getReactions() {
    return this.reactions.map(r => r.emoji);
  }

  /**
   * Get the last sent message
   */
  getLastMessage() {
    return this.sentMessages[this.sentMessages.length - 1];
  }

  /**
   * Get all sent messages
   */
  getAllMessages() {
    return [...this.sentMessages];
  }

  /**
   * Get messages sent to a specific JID
   */
  getMessagesTo(jid) {
    return this.sentMessages.filter(m => m.jid === jid);
  }

  /**
   * Check if a message with specific text was sent
   */
  hasMessageWithText(text) {
    return this.sentMessages.some(m => 
      m.content.text && m.content.text.includes(text)
    );
  }

  /**
   * Check if a message with specific content type was sent
   */
  hasMessageWithType(type) {
    return this.sentMessages.some(m => 
      m.content[type] !== undefined
    );
  }

  /**
   * Mock implementation of groupMetadata
   */
  async groupMetadata(jid) {
    const metadata = this._groupMetadata.get(jid);
    if (metadata) {
      return metadata;
    }
    // Return default mock metadata
    return {
      id: jid,
      subject: 'Test Group',
      participants: [
        { id: '1234567890@s.whatsapp.net', admin: 'superadmin' },
        { id: '9876543210@s.whatsapp.net', admin: 'admin' },
        { id: '5555555555@s.whatsapp.net', admin: null }
      ]
    };
  }

  /**
   * Mock implementation of profilePictureUrl
   */
  async profilePictureUrl(jid, type) {
    const url = this._profilePictures.get(jid);
    if (url) {
      return url;
    }
    // Return a default test URL
    return `https://example.com/pp-${jid}.jpg`;
  }

  /**
   * Mock implementation of getName
   */
  async getName(jid) {
    return `User-${jid.split('@')[0]}`;
  }

  /**
   * Mock implementation of downloadMediaMessage
   */
  async downloadMediaMessage(mediaMsg, type, options, extra) {
    // Return a small test buffer
    return Buffer.from('test-media-data');
  }

  /**
   * Mock implementation of downloadContentFromMessage
   */
  async downloadContentFromMessage(message, type) {
    // Return a readable stream with test data
    const { Readable } = require('stream');
    const stream = new Readable();
    stream.push(Buffer.from('test-content-data'));
    stream.push(null);
    return stream;
  }
}

/**
 * Create a mock message object
 * @param {object} overrides - Properties to override
 */
function createMockMessage(overrides = {}) {
  const defaults = {
    key: {
      remoteJid: '1234567890@s.whatsapp.net',
      fromMe: false,
      id: `mock-${Date.now()}`,
      participant: '1234567890@s.whatsapp.net'
    },
    message: {
      conversation: ''
    },
    messageTimestamp: {
      low: Date.now(),
      high: 0
    },
    pushName: 'Test User',
    ...overrides
  };
  return defaults;
}

/**
 * Create a mock quoted message
 * @param {object} content - Content of the quoted message
 */
function createMockQuotedMessage(content) {
  return {
    key: {
      remoteJid: '1234567890@s.whatsapp.net',
      fromMe: false,
      id: `quoted-${Date.now()}`,
      participant: '1234567890@s.whatsapp.net'
    },
    message: content,
    messageTimestamp: {
      low: Date.now() - 1000,
      high: 0
    }
  };
}

/**
 * Create a mock extended text message (for commands)
 * @param {string} text - Command text
 * @param {object} quoted - Quoted message (optional)
 */
function createMockExtendedTextMessage(text, quoted = null) {
  const message = {
    extendedTextMessage: {
      text,
      contextInfo: {}
    }
  };
  
  if (quoted) {
    message.extendedTextMessage.contextInfo.quotedMessage = quoted;
    message.extendedTextMessage.contextInfo.stanzaId = `stanza-${Date.now()}`;
    message.extendedTextMessage.contextInfo.participant = quoted.key?.participant || '1234567890@s.whatsapp.net';
  }
  
  return message;
}

/**
 * Create a mock image message
 */
function createMockImageMessage() {
  return {
    imageMessage: {
      url: 'https://example.com/image.jpg',
      mimetype: 'image/jpeg',
      fileLength: 1024,
      height: 512,
      width: 512
    }
  };
}

/**
 * Create a mock video message
 */
function createMockVideoMessage() {
  return {
    videoMessage: {
      url: 'https://example.com/video.mp4',
      mimetype: 'video/mp4',
      fileLength: 10240,
      height: 720,
      width: 1280
    }
  };
}

/**
 * Create a mock audio message
 */
function createMockAudioMessage() {
  return {
    audioMessage: {
      url: 'https://example.com/audio.mp3',
      mimetype: 'audio/mpeg',
      fileLength: 5120,
      seconds: 10
    }
  };
}

/**
 * Create a mock sticker message
 */
function createMockStickerMessage() {
  return {
    stickerMessage: {
      url: 'https://example.com/sticker.webp',
      mimetype: 'image/webp',
      fileLength: 2048
    }
  };
}

/**
 * Create a mock document message
 */
function createMockDocumentMessage() {
  return {
    documentMessage: {
      url: 'https://example.com/document.pdf',
      mimetype: 'application/pdf',
      fileName: 'document.pdf',
      fileLength: 51200
    }
  };
}

module.exports = {
  MockWASocket,
  MockSignalRepository,
  createMockMessage,
  createMockQuotedMessage,
  createMockExtendedTextMessage,
  createMockImageMessage,
  createMockVideoMessage,
  createMockAudioMessage,
  createMockStickerMessage,
  createMockDocumentMessage
};
