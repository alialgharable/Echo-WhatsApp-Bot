const puppeteer = require("puppeteer-core");
const { execFile } = require("child_process");
const fs = require("fs");
const path = require("path");
const { checkPublicUrl } = require("../utils/urlSafety");

// Indirection so tests can avoid launching a browser or touching the network.
const deps = { puppeteer, checkPublicUrl, browshScreenshot: (url) => browshScreenshot(url) };

function isTermux() {
    return (
        process.platform === "android" ||
        process.env.PREFIX?.includes("com.termux")
    );
}

function browshScreenshot(url) {
    return new Promise((resolve, reject) => {
        const tempDir = path.join(__dirname, "../temp");
        if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir);

        const out = path.join(tempDir, "ss-fallback.png");

        execFile(
            "browsh",
            ["--screenshot", out, url],
            { timeout: 30000 },
            (err) => {
                if (err) return reject(err);
                resolve(fs.readFileSync(out));
            }
        );
    });
}

module.exports = {
    name: "ss",
    description: "Screenshot a website",
    requiresMedia: true,

    run: async ({ sock, msg, args }) => {
        const jid = msg.key.remoteJid;
        const input = args[0];

        if (!input) {
            return sock.sendMessage(jid, {
                text: "❌ Usage: .ss <url>"
            });
        }

        // Only public http(s) sites: never localhost, the router or other
        // devices on the owner's network.
        const check = await deps.checkPublicUrl(input);
        if (!check.ok) {
            return sock.sendMessage(jid, { text: `❌ ${check.reason}` });
        }
        const url = check.url;

        await sock.sendMessage(jid, {
            text: "📸 Taking screenshot..."
        });

        let browser;

        try {

            browser = await deps.puppeteer.launch({
                executablePath: isTermux()
                    ? "/data/data/com.termux/files/usr/bin/chromium-browser"
                    : "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
                args: [
                    "--no-sandbox",
                    "--disable-setuid-sandbox",
                    "--disable-gpu",
                    "--no-zygote",
                    "--single-process"
                ],
                headless: "new"
            });

            const page = await browser.newPage();

            // Re-check every request the page makes (redirects, frames, images,
            // scripts) so a public page cannot pull in a private address.
            const hostVerdicts = new Map();
            await page.setRequestInterception(true);
            page.on("request", async (request) => {
                try {
                    const reqUrl = new URL(request.url());
                    if (reqUrl.protocol === "data:" || reqUrl.protocol === "blob:") {
                        return request.continue();
                    }
                    if (reqUrl.protocol !== "http:" && reqUrl.protocol !== "https:") {
                        return request.abort("blockedbyclient");
                    }
                    const origin = reqUrl.origin;
                    if (!hostVerdicts.has(origin)) {
                        hostVerdicts.set(origin, deps.checkPublicUrl(origin).then((r) => r.ok));
                    }
                    return (await hostVerdicts.get(origin))
                        ? request.continue()
                        : request.abort("blockedbyclient");
                } catch {
                    try { await request.abort("blockedbyclient"); } catch { }
                }
            });

            await page.goto(url, {
                waitUntil: "networkidle2",
                timeout: 30000
            });

            const buffer = await page.screenshot({ fullPage: true });
            await browser.close();

            return sock.sendMessage(jid, {
                image: buffer,
                caption: "🖼 Screenshot (Chromium)"
            });

        } catch (puppeteerErr) {
            if (browser) {
                try { await browser.close(); } catch { }
            }

            try {
                const buffer = await deps.browshScreenshot(url);

                return sock.sendMessage(jid, {
                    image: buffer,
                    caption: "🖼 Screenshot (fallback)"
                });

            } catch (fallbackErr) {
                // Details go to the console only: stack traces contain local paths.
                console.error("SS: puppeteer failed:", puppeteerErr?.message || puppeteerErr);
                console.error("SS: browsh fallback failed:", fallbackErr?.message || fallbackErr);
                return sock.sendMessage(jid, {
                    text: "❌ Screenshot failed. The site may be unreachable, or no supported browser is installed on the bot computer."
                });
            }
        }
    },

    // Exposed for tests
    _deps: deps
};
