'use strict';

const { makeid } = require('./id');
const express = require('express');
const fs = require('fs');
const path = require('path');
const pino = require('pino');

const router = express.Router();
const SESSION_PREFIX = 'Aryan-X:~';
const logger = pino({ level: 'silent' });
const WA_WEB_VERSION = [2, 3000, 1056653580];
const PAIRING_TIMEOUT_MS = 30000;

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
  let socket;
  let pairingCodeRequested = false;
  let sessionDelivered = false;
  let failed = false;

  function stopSocket() {
    try { socket?.ws?.close(); } catch {}
  }

  function fail(error, status = 503) {
    if (failed || sessionDelivered) return;
    failed = true;
    clearTimeout(pairingTimer);
    console.error('Pairing failed:', error.message);
    stopSocket();
    removeTempDirectory(tempDir);
    if (!res.headersSent && !res.destroyed) {
      res.status(status).json({
        error: status === 504
          ? 'Timed out waiting for WhatsApp. Please try again.'
          : 'Could not start WhatsApp pairing. Please try again.'
      });
    }
  }

  const pairingTimer = setTimeout(() => {
    fail(new Error('Timed out waiting for WhatsApp pairing code'), 504);
  }, PAIRING_TIMEOUT_MS);

  res.on('close', () => {
    if (!res.writableEnded && !sessionDelivered) {
      failed = true;
      clearTimeout(pairingTimer);
      stopSocket();
      removeTempDirectory(tempDir);
    }
  });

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
      const { state, saveCreds } = await useMultiFileAuthState(tempDir);

      socket = makeWASocket({
        version: WA_WEB_VERSION,
        auth: state,
        printQRInTerminal: false,
        logger,
        browser: Browsers.ubuntu('Chrome')
      });

      socket.ev.on('creds.update', saveCreds);
      socket.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
        if (qr && !state.creds.registered && !pairingCodeRequested && !failed) {
          pairingCodeRequested = true;
          try {
            const code = await socket.requestPairingCode(number);
            if (failed) return;
            clearTimeout(pairingTimer);
            if (!res.headersSent && !res.destroyed) res.json({ code });
          } catch (error) {
            fail(error);
          }
        }

        if (connection === 'open' && !sessionDelivered && !failed) {
          sessionDelivered = true;
          clearTimeout(pairingTimer);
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
            stopSocket();
            removeTempDirectory(tempDir);
          }
          return;
        }

        if (connection === 'close' && !sessionDelivered && !failed) {
          const statusCode = lastDisconnect?.error?.output?.statusCode;
          const loggedOut = statusCode === DisconnectReason.loggedOut || statusCode === 401;
          if (loggedOut || pairingCodeRequested) {
            fail(new Error(`WhatsApp connection closed (${statusCode ?? 'unknown status'})`));
            return;
          }

          await delay(3000);
          if (!failed && !res.destroyed) await startPairing();
        }
      });
    } catch (error) {
      fail(error);
    }
  }

  await startPairing();
});

module.exports = router;
