'use strict';

const { makeid } = require('./id');
const QRCode = require('qrcode');
const express = require('express');
const path = require('path');
const fs = require('fs');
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

router.get('/', async (_req, res) => {
  const tempDir = path.join(__dirname, 'temp', makeid());
  let completed = false;
  let reconnecting = false;

  async function startQrLogin() {
    let socket;
    try {
      const baileys = await import('@whiskeysockets/baileys');
      const {
        default: makeWASocket,
        useMultiFileAuthState,
        Browsers,
        delay,
        DisconnectReason
      } = baileys;
      const version = await getCachedWaWebVersion(baileys.fetchLatestWaWebVersion);
      const { state, saveCreds } = await useMultiFileAuthState(tempDir);

      socket = makeWASocket({
        ...(version ? { version } : {}),
        auth: state,
        printQRInTerminal: false,
        logger,
        browser: Browsers.macOS('Desktop')
      });

      socket.ev.on('creds.update', saveCreds);
      socket.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
        try {
          if (qr && !res.headersSent && !completed) {
            const image = await QRCode.toBuffer(qr);
            if (!res.headersSent) {
              res.type('png').set('Cache-Control', 'no-store, private').send(image);
            }
          }

          if (connection === 'open' && !completed) {
            completed = true;
            await delay(1500);
            await saveCreds();

            const credsPath = path.join(tempDir, 'creds.json');
            const creds = await fs.promises.readFile(credsPath);
            const sessionId = SESSION_PREFIX + Buffer.from(creds).toString('base64');

            const sessionMessage = await socket.sendMessage(socket.user.id, {
              text: sessionId
            });
            await socket.sendMessage(socket.user.id, {
              text: 'Session generated. Keep it private; anyone with it may access your linked WhatsApp session.'
            }, { quoted: sessionMessage });

            await delay(500);
            try { socket.ws.close(); } catch {}
            removeTempDirectory(tempDir);
            return;
          }

          if (connection === 'close' && !completed && !reconnecting) {
            const statusCode = lastDisconnect?.error?.output?.statusCode;
            if (statusCode === DisconnectReason.loggedOut || statusCode === 401) {
              removeTempDirectory(tempDir);
              return;
            }

            reconnecting = true;
            await delay(3000);
            if (!res.destroyed) {
              reconnecting = false;
              await startQrLogin();
            } else {
              removeTempDirectory(tempDir);
            }
          }
        } catch (error) {
          completed = true;
          console.error('QR session failed:', error.message);
          try { socket?.ws?.close(); } catch {}
          removeTempDirectory(tempDir);
          if (!res.headersSent) {
            res.status(503).json({ error: 'Could not complete WhatsApp QR pairing.' });
          }
        }
      });
    } catch (error) {
      console.error('QR pairing could not start:', error.message);
      removeTempDirectory(tempDir);
      if (!res.headersSent) {
        res.status(503).json({ error: 'Could not start WhatsApp QR pairing. Please try again.' });
      }
    }
  }

  await startQrLogin();
});

module.exports = router;
