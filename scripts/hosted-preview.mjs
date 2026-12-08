// Mirrors Vercel's static frontend plus one read-only function. No local MQTT,
// device simulator, SQLite, WebSocket server, or background cloud uploader.
import 'dotenv/config';
import express from 'express';
import { resolve } from 'node:path';
import { handleCloudRequest } from '../server/cloud-view.js';

const app = express();
app.all('/api/cloud', (req, res) => handleCloudRequest(req, res));
app.use('/api', (_req, res) => res.status(404).json({ error: 'No local device backend is hosted here.' }));
app.use(express.static(resolve('dist')));
app.listen(Number(process.env.HOSTED_PORT || 4173), '127.0.0.1', () => {
  console.log('Hosted cloud preview: http://127.0.0.1:4173/?source=cloud');
});
