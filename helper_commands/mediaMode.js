/**
 * Media Mode Persistence
 * 
 * Manages the persistent media mode state using atomic file operations.
 * Default: enabled (true) if file doesn't exist or is unreadable.
 */

const fs = require('fs');
const path = require('path');

const MEDIA_MODE_FILE = path.join(__dirname, '../.mediamode');
const MEDIA_MODE_TEMP = path.join(__dirname, '../.mediamode.tmp');

// In-memory cache (set by mediaon/mediaoff commands)
let mediaModeCache = null;

/**
 * Load media mode state from persistent file
 * Returns true if enabled, false if disabled
 * Defaults to true if file doesn't exist or is unreadable
 * @returns {boolean}
 */
function loadMediaMode() {
  // Return cached value if available
  if (mediaModeCache !== null) {
    return mediaModeCache;
  }

  // Try to read from persistent file
  try {
    if (fs.existsSync(MEDIA_MODE_FILE)) {
      const data = fs.readFileSync(MEDIA_MODE_FILE, 'utf8');
      const trimmed = data.trim().toLowerCase();
      
      if (trimmed === 'true') {
        mediaModeCache = true;
        return true;
      } else if (trimmed === 'false') {
        mediaModeCache = false;
        return false;
      }
    }
  } catch (err) {
    // File exists but is unreadable - log and default to enabled
    console.error('MediaMode: Error reading persistence file, defaulting to enabled:', err);
  }

  // Default to enabled
  mediaModeCache = true;
  return true;
}

/**
 * Save media mode state to persistent file atomically
 * Uses temp file + rename for atomicity
 * @param {boolean} enabled - true to enable, false to disable
 * @returns {boolean} - true if save succeeded, false otherwise
 */
function saveMediaMode(enabled) {
  const data = enabled ? 'true' : 'false';
  
  try {
    // Write to temp file first
    fs.writeFileSync(MEDIA_MODE_TEMP, data, 'utf8');
    
    // Atomic rename
    fs.renameSync(MEDIA_MODE_TEMP, MEDIA_MODE_FILE);
    
    // Update cache
    mediaModeCache = enabled;
    
    return true;
  } catch (err) {
    // Clean up temp file if it exists
    try {
      if (fs.existsSync(MEDIA_MODE_TEMP)) {
        fs.unlinkSync(MEDIA_MODE_TEMP);
      }
    } catch {}
    
    console.error('MediaMode: Error saving state:', err);
    return false;
  }
}

/**
 * Check if media mode is enabled
 * @returns {boolean}
 */
function isMediaEnabled() {
  return loadMediaMode();
}

/**
 * Enable media mode persistently
 * @returns {boolean} - true if persisted successfully
 */
function enableMediaMode() {
  return saveMediaMode(true);
}

/**
 * Disable media mode persistently
 * @returns {boolean} - true if persisted successfully
 */
function disableMediaMode() {
  return saveMediaMode(false);
}

/**
 * Reset in-memory cache (for testing)
 */
function resetCache() {
  mediaModeCache = null;
}

/**
 * Clear persistence file (for testing)
 */
function clearPersistence() {
  mediaModeCache = null;
  try {
    if (fs.existsSync(MEDIA_MODE_FILE)) {
      fs.unlinkSync(MEDIA_MODE_FILE);
    }
    if (fs.existsSync(MEDIA_MODE_TEMP)) {
      fs.unlinkSync(MEDIA_MODE_TEMP);
    }
  } catch {}
}

module.exports = {
  isMediaEnabled,
  enableMediaMode,
  disableMediaMode,
  // Testing helpers
  resetCache,
  clearPersistence,
  MEDIA_MODE_FILE,
  MEDIA_MODE_TEMP
};
