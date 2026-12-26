import { json, getEnv, requireConfig, authenticate, claimUsage, createAnalysisJob, removeTemporaryObject } from './_shared.mjs';

const MAX_FILES = 5;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_BYTES = 40 * 1024 * 1024;
const ALLOWED_MIME = /^(image\/(jpeg|png|webp|heic|heif|gif)|audio\/(mpeg|mp3|wav|x-wav|ogg|webm|mp4|m4a|x-m4a|aac|flac)|video\/(mp4|mpeg|webm|quicktime|x-msvideo|3gpp)|application\/pdf|text\/(plain|csv|html|markdown)|application\/(json|octet-stream))$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default async (request) => {
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const env = getEnv();
  const missing = requireConfig(env);
  if (missing.length) return json(503, { error: `Backend setup is incomplete. Missing: ${missing.join(', ')}.` });

  let body;
  try { body = await request.json(); } catch { return json(400, { error: 'Invalid request body.' }); }
  const concern = String(body.concern || '').trim().slice(0, 3000);
  const evidence = String(body.evidence || '').trim().slice(0, 30000);
  const files = Array.isArray(body.files) ? body.files : [];
  const jobId = String(body.jobId || '');
  if (!UUID.test(jobId)) return json(400, { error: 'A valid analysis job identifier is required.' });
  if (!concern && !evidence && files.length === 0) return json(400, { error: 'Add a concern, text evidence or a media file.' });
  if (files.length > MAX_FILES) return json(400, { error: `A maximum of ${MAX_FILES} media files is allowed.` });
  const totalSize = files.reduce((sum, file) => sum + (Number(file.size) || 0), 0);
  if (files.some((file) => !file.path || Number(file.size) <= 0 || Number(file.size) > MAX_FILE_BYTES) || totalSize > MAX_TOTAL_BYTES) {
    return json(400, { error: 'One or more uploaded files exceed the permitted size.' });
  }
  if (files.some((file) => !ALLOWED_MIME.test(String(file.mimeType || '')))) return json(400, { error: 'One or more uploaded file types are not supported.' });

  let auth;
  try { auth = await authenticate(request, env); } catch { return json(503, { error: 'Could not verify your account. Try again.' }); }
  if (auth.error) return json(auth.status, { error: auth.error });
  const userId = auth.user.id;
  if (files.some((file) => !String(file.path).startsWith(`${userId}/`) || String(file.path).includes('..'))) {
    return json(403, { error: 'An uploaded file does not belong to this account.' });
  }

  try {
    const usageAllowed = await claimUsage(userId, env);
    if (!usageAllowed) {
      await Promise.allSettled(files.map((file) => removeTemporaryObject(file.path, env)));
      return json(429, { error: 'Daily analysis limit reached. Please try again tomorrow.' });
    }
    await createAnalysisJob(userId, jobId, env);
    return json(202, { jobId, status: 'queued', message: 'Your evidence is queued for analysis.' });
  } catch (error) {
    // A queued job could not be created, so remove the user's staged files now.
    await Promise.allSettled(files.map((file) => removeTemporaryObject(file.path, env)));
    console.error('SPOTTER job creation failed:', error);
    return json(503, { error: error.message || 'Could not start this investigation.' });
  }
};
