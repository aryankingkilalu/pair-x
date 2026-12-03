'use strict';

const { makeid } = require('./id');
const express = require('express');
const fs = require('fs');
const path = require('path');
const pino = require('pino');

const router = express.Router();
const SESSION_PREFIX = 'Aryan-X:~';
const logger = pino({ level: 'silent' });
let waWebVersionPromise;

async function getCachedWaWebVersion(fetchLatestWaWebVersion) {
  if (!waWebVersionPromise) {
    waWebVersionPromise = fetchLatestWaWebVersion()
      .then(result => {
        if (result?.error || !result?.version) throw result?.error || new Error('No version returned');
        return result.version;
      })
      .catch(error => {
        console.warn('Using Baileys default WhatsApp Web version:', error.message);
        return undefined;
      });
  }
  return waWebVersionPromise;
}

function removeTempDirectory(directory) {
  fs.rmSync(directory, { recursive: true, force: true });
}

router.get('/', async (req, res) => {
  const number = typeof req.query.number === 'string'
    ? req.query.number.replace(/\D/g, '')
    : '';

  if (number.length < 7 || number.length > 15) {
    return res.status(400).json({
      error: 'Enter a WhatsApp number with country code, using 7 to 15 digits.'
    });
  }

  const tempDir = path.join(__dirname, 'temp', makeid());
  let pairingCodeSent = false;
  let sessionDelivered = false;

  async function startPairing() {
    try {
      const baileys = await import('@whiskeysockets/baileys');
      const {
        default: makeWASocket,
        useMultiFileAuthState,
        delay,
        Browsers,
        DisconnectReason
      } = baileys;
      const version = await getCachedWaWebVersion(baileys.fetchLatestWaWebVersion);
      const { state, saveCreds } = await useMultiFileAuthState(tempDir);

      const socket = makeWASocket({
        ...(version ? { version } : {}),
        auth: state,
        printQRInTerminal: false,
        logger,
        browser: Browsers.ubuntu('Chrome')
      });

      socket.ev.on('creds.update', saveCreds);
      socket.ev.on('connection.update', async ({ connection, lastDisconnect }) => {
        if (connection === 'open' && !sessionDelivered) {
          sessionDelivered = true;
          try {
            await delay(1500);
            const credsPath = path.join(tempDir, 'creds.json');
            const creds = await fs.promises.readFile(credsPath);
            const sessionId = SESSION_PREFIX + Buffer.from(creds).toString('base64');
            await socket.sendMessage(socket.user.id, { text: sessionId });
            await socket.sendMessage(socket.user.id, {
              text: 'Session generated. Keep it private; anyone with it may access your linked WhatsApp session.'
            });
          } catch (error) {
            console.error('Could not deliver the WhatsApp session:', error.message);
          } finally {
            try { socket.ws.close(); } catch {}
            removeTempDirectory(tempDir);
          }
          return;
        }

        if (connection === 'close' && !sessionDelivered) {
          const statusCode = lastDisconnect?.error?.output?.statusCode;
          const loggedOut = statusCode === DisconnectReason.loggedOut || statusCode === 401;

          if (!loggedOut && !pairingCodeSent) {
            await delay(3000);
            await startPairing();
          } else {
            removeTempDirectory(tempDir);
          }
        }
      });

      if (!state.creds.registered) {
        await delay(1500);
        const code = await socket.requestPairingCode(number, 'ARYANXMD');
        pairingCodeSent = true;
        if (!res.headersSent) res.json({ code });
      }
    } catch (error) {
      console.error('Pairing failed:', error.message);
      removeTempDirectory(tempDir);
      if (!res.headersSent) {
        res.status(503).json({ error: 'Could not start WhatsApp pairing. Please try again.' });
      }
    }
  }

  await startPairing();
});

module.exports = router;
