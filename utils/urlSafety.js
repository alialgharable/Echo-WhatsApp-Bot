/**
 * Guard for features that fetch user-supplied URLs (e.g. .ss screenshots):
 * only public http(s) addresses are allowed, so a chat user cannot make the
 * bot open pages on the owner's computer or home network (localhost, router
 * admin pages, cloud metadata endpoints, ...).
 */

const net = require("net");
const dns = require("dns").promises;

const blocked = new net.BlockList();
// IPv4 ranges that are not publicly routable
for (const [addr, prefix] of [
    ["0.0.0.0", 8],        // "this network"
    ["10.0.0.0", 8],       // private
    ["100.64.0.0", 10],    // carrier-grade NAT
    ["127.0.0.0", 8],      // loopback
    ["169.254.0.0", 16],   // link-local / cloud metadata
    ["172.16.0.0", 12],    // private
    ["192.0.0.0", 24],     // IETF protocol assignments
    ["192.0.2.0", 24],     // documentation
    ["192.168.0.0", 16],   // private
    ["198.18.0.0", 15],    // benchmarking
    ["198.51.100.0", 24],  // documentation
    ["203.0.113.0", 24],   // documentation
    ["224.0.0.0", 4],      // multicast
    ["240.0.0.0", 4],      // reserved + broadcast
]) blocked.addSubnet(addr, prefix, "ipv4");
// IPv6
for (const [addr, prefix] of [
    ["::", 128],           // unspecified
    ["::1", 128],          // loopback
    ["fc00::", 7],         // unique local
    ["fe80::", 10],        // link-local
    ["ff00::", 8],         // multicast
    ["2001:db8::", 32],    // documentation
]) blocked.addSubnet(addr, prefix, "ipv6");

/**
 * @param {string} ip IPv4 or IPv6 literal
 * @returns {boolean} true when the address must not be contacted
 */
function isBlockedAddress(ip) {
    const family = net.isIP(ip);
    if (!family) return true;
    if (family === 6) {
        // IPv4-mapped IPv6 (::ffff:127.0.0.1) -> check the IPv4 part
        const mapped = ip.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
        if (mapped) return blocked.check(mapped[1], "ipv4");
        return blocked.check(ip, "ipv6");
    }
    return blocked.check(ip, "ipv4");
}

/**
 * Validate a user-supplied URL and make sure its host resolves only to public addresses.
 * @param {string} text
 * @param {{ lookup?: (host: string) => Promise<string[]> }} [opts]
 * @returns {Promise<{ ok: true, url: string } | { ok: false, reason: string }>}
 */
async function checkPublicUrl(text, { lookup = defaultLookup } = {}) {
    let url;
    try {
        url = new URL(String(text || "").trim());
    } catch {
        return { ok: false, reason: "That is not a valid link. Use a full address like https://example.com" };
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
        return { ok: false, reason: "Only http:// and https:// links are supported." };
    }
    if (url.username || url.password) {
        return { ok: false, reason: "Links with a username or password are not supported." };
    }

    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
        return { ok: false, reason: "Local or private network addresses are not allowed." };
    }

    let addresses;
    if (net.isIP(host)) {
        addresses = [host];
    } else {
        try {
            addresses = await lookup(host);
        } catch {
            return { ok: false, reason: "That website could not be found." };
        }
    }
    if (!addresses.length || addresses.some(isBlockedAddress)) {
        return { ok: false, reason: "Local or private network addresses are not allowed." };
    }

    return { ok: true, url: url.toString() };
}

async function defaultLookup(host) {
    const results = await dns.lookup(host, { all: true, verbatim: true });
    return results.map((r) => r.address);
}

module.exports = { isBlockedAddress, checkPublicUrl };
