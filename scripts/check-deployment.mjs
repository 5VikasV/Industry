const base = process.argv[2];
if (!base || !/^https?:\/\//.test(base)) {
  console.error('Usage: npm run check:deployment -- https://your-project.vercel.app');
  process.exit(2);
}
try {
  const response = await fetch(new URL('/api/cloud', base), { signal: AbortSignal.timeout(15000) });
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
    throw new Error(`Cloud function unavailable (HTTP ${response.status}). Deploy api/cloud.js alongside the Vite frontend.`);
  }
  const value = await response.json();
  if (!['unconfigured', 'empty', 'available', 'error'].includes(value.status)) throw new Error('Invalid cloud API response.');
  console.log(`Hosted API: reachable. Cloud status: ${value.status}.`);
  console.log(`Channel: ${value.channelId ?? 'not configured'}. Last accepted sample: ${value.latest?.timestamp ?? 'none'}.`);
  console.log('This checks deployment and records only; it does not establish physical motor operation.');
  if (value.status === 'error') process.exitCode = 1;
} catch (error) { console.error(error.message); process.exitCode = 1; }
