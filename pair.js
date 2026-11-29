'use strict';

const { makeid } = require('./id');
const express = require('express');
const fs = require('fs');
const path = require('path');
const router = express.Router();
const pino = require('pino');
const {
    default: makeWASocket,
    useMultiFileAuthState,
    delay,
    makeCacheableSignalKeyStore,
    Browsers,
    DisconnectReason
} = require('@whiskeysockets/baileys');

let cloneConfig = {};
try {
    cloneConfig = require('./clone');
} catch (_err) {
    cloneConfig = {};
}

const brandName = (cloneConfig.brand && cloneConfig.brand.name) || 'ARYAN MD';
const botName = (cloneConfig.brand && cloneConfig.brand.botName) || 'ARYAN MD Bot';
const ownerName = (cloneConfig.brand && cloneConfig.brand.owner) || 'Aryan';
const developerName = (cloneConfig.brand && cloneConfig.brand.developer) || 'Aryan';
const sessionPrefix =
    cloneConfig.session && typeof cloneConfig.session.prefix === 'string'
        ? cloneConfig.session.prefix
        : 'Aryan-X:~';

function formatText(template, extra = {}) {
    const replacements = {
        '{name}': brandName,
        '{botName}': botName,
        '{owner}': ownerName,
        '{developer}': developerName,
        '{year}': String(new Date().getFullYear()),
        ...extra,
    };

    return Object.entries(replacements).reduce(
        (acc, [key, value]) => acc.split(key).join(value),
        template
    );
}

function removeFile(filePath) {
    if (!fs.existsSync(filePath)) return false;
    fs.rmSync(filePath, { recursive: true, force: true });
    return true;
}

router.get('/', async (req, res) => {
    const id = makeid();
    let num = req.query.number;

    if (!num || typeof num !== 'string') {
        return res.status(400).send({ error: 'Please provide a valid WhatsApp number (?number=2557XXXXXXXX)' });
    }

    num = num.replace(/[^0-9]/g, '');
    if (num.length < 7) {
        return res.status(400).send({ error: 'Invalid phone number format. Include country code without +.' });
    }

    const tempDir = path.join(__dirname, 'temp', id);
    let pairingSent = false;

    async function startAryanPair() {
        const { state, saveCreds } = await useMultiFileAuthState(tempDir);

        try {
            const sock = makeWASocket({
                auth: {
                    creds: state.creds,
                    keys: makeCacheableSignalKeyStore(
                        state.keys,
                        pino({ level: 'silent' })
                    ),
                },
                printQRInTerminal: false,
                logger: pino({ level: 'silent' }),
                browser: Browsers.ubuntu('Chrome'),
            });

            if (!sock.authState.creds.registered) {
                await delay(1500);
                const customPairingCode = 'ARYANXMD';
                const code = await sock.requestPairingCode(num, customPairingCode);

                if (!res.headersSent && !pairingSent) {
                    pairingSent = true;
                    await res.send({ code });
                }
            }

            sock.ev.on('creds.update', saveCreds);

            sock.ev.on('connection.update', async (update) => {
                const { connection, lastDisconnect } = update;

                if (connection === 'open') {
                    try {
                        await delay(4000);
                        const credsPath = path.join(tempDir, 'creds.json');
                        if (!fs.existsSync(credsPath)) {
                            throw new Error('creds.json not found');
                        }

                        const credsData = fs.readFileSync(credsPath);
                        const b64data = Buffer.from(credsData).toString('base64');
                        const finalSessionId = `${sessionPrefix}${b64data}`;

                        const sessionMsg = await sock.sendMessage(sock.user.id, {
                            text: finalSessionId,
                        });

                        const rawInfoMessage =
                            cloneConfig.session && typeof cloneConfig.session.message === 'string' && cloneConfig.session.message.trim()
                                ? cloneConfig.session.message
                                : `*Session ID Generated*\n\n🟢 Paired successfully for *${brandName}*\n✅ Session active (Type: Base64)\n\n> Powered by {name}`;

                        const infoText = formatText(rawInfoMessage);

                        await sock.sendMessage(
                            sock.user.id,
                            { text: infoText },
                            { quoted: sessionMsg }
                        );

                        await delay(500);
                    } finally {
                        try {
                            sock.ws.close();
                        } catch (_closeErr) {
                            // Ignore socket close error after delivery
                        }
                        removeFile(tempDir);
                    }
                } else if (connection === 'close') {
                    const statusCode =
                        lastDisconnect &&
                        lastDisconnect.error &&
                        lastDisconnect.error.output
                            ? lastDisconnect.error.output.statusCode
                            : null;

                    if (statusCode !== DisconnectReason.loggedOut && statusCode !== 401 && !pairingSent) {
                        await delay(5000);
                        await startAryanPair();
                    } else if (statusCode === DisconnectReason.loggedOut || statusCode === 401) {
                        removeFile(tempDir);
                    }
                }
            });
        } catch (err) {
            console.error('ARYAN pairing error:', err.message);
            removeFile(tempDir);
            if (!res.headersSent) {
                await res.status(503).send({ code: 'Service Currently Unavailable' });
            }
        }
    }

    return startAryanPair();
});

module.exports = router;
               
