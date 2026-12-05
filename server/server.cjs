const express = require('express');
const axios = require('axios');
const path = require('node:path');
const { Storage } = require('@google-cloud/storage');
const { UsageTracker, GcsStore } = require('./usage.cjs');

const app = express();
const model = 'gemini-3.5-flash-lite';
const key = process.env.GEMINI_API_KEY || process.env.API_KEY;
const bucket = process.env.USAGE_BUCKET;
if (!key || !bucket) throw new Error('API_KEY and USAGE_BUCKET must be configured on the server.');
const tracker = new UsageTracker(new GcsStore(new Storage().bucket(bucket),
  'services/mastery-deck-ai/usage/ledger.json'));

app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.get('/api/usage', async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  try { res.json(await tracker.read()); }
  catch { res.status(503).json({ error: 'Usage tracking is temporarily unavailable.' }); }
});

app.post('/api-proxy/v1beta/models/:action', async (req, res) => {
  if (req.params.action !== `${model}:generateContent`) {
    return res.status(400).json({ error: { message: 'Only the configured free model is supported.' } });
  }
  // Search grounding is unavailable on this project's free tier.
  if (req.body.tools?.length) return res.status(400).json({ error: { message: 'Live search is unavailable in free mode.' } });
  let id;
  try { id = await tracker.reserve(); }
  catch (error) {
    if (error.status === 429) res.set('Retry-After', '60');
    return res.status(error.status || 503).json({ error: { message: error.status ? error.message : 'Usage tracking is temporarily unavailable. Please try again.' } });
  }
  try {
    const response = await axios.post(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      req.body, { headers: { 'x-goog-api-key': key }, timeout: 240000, validateStatus: () => true }
    );
    try { await tracker.finish(id, response.data?.usageMetadata?.promptTokenCount); }
    catch { console.error('Unable to finalize usage counters.'); }
    res.status(response.status).json(response.data);
  } catch {
    try { await tracker.finish(id); } catch { console.error('Unable to finalize failed request.'); }
    res.status(502).json({ error: { message: 'The AI service could not be reached. Please try again.' } });
  }
});

app.use(express.static(path.join(__dirname, 'dist'), {
  setHeaders(res, file) { if (file.endsWith('.html')) res.set('Cache-Control', 'no-cache'); }
}));
app.get('/health', (_req, res) => res.json({ ok: true }));
app.listen(process.env.PORT || 8080, '0.0.0.0', () => console.log('Mastery Deck server ready.'));
