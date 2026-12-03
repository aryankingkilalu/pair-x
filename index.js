'use strict';

const express = require('express');
const path = require('path');

const app = express();
const port = Number(process.env.PORT) || 8000;

app.disable('x-powered-by');
app.use('/qr', require('./qr'));
app.use('/code', require('./pair'));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.get('/pair', (_req, res) => {
  res.sendFile(path.join(__dirname, 'pair.html'));
});

app.get('/qr.html', (_req, res) => {
  res.sendFile(path.join(__dirname, 'qr.html'));
});

app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'main.html'));
});

app.listen(port, '0.0.0.0', () => {
  console.log(`ARYAN Session Generator listening on port ${port}`);
});

module.exports = app;
