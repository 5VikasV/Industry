import { handleCloudRequest } from '../server/cloud-view.js';

export default async function handler(req, res) {
  return handleCloudRequest(req, res);
}
