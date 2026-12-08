import 'dotenv/config';
import { createCloudView } from '../server/cloud-view.js';

// A read-only diagnostic. This does not generate a sample or upload test values.
const view = await createCloudView()('24h');
console.log(JSON.stringify({
  status: view.status, channelId: view.channelId, channelUrl: view.channelUrl,
  latestTimestamp: view.latest?.timestamp ?? null, lastEntryId: view.lastEntryId,
  sourceDeclaredByBridge: view.sourceVerified,
  recordsInLast24Hours: view.history.length, error: view.error,
  note: 'A valid cloud record is delivery evidence; physical sensor accuracy still requires calibration and hardware checks.',
}, null, 2));
if (view.status === 'unconfigured' || view.status === 'error') process.exitCode = 2;
