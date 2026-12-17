import { drainUploads } from '../lib/chat-cleanup.js';

// Cron only. No fetch handler, public route or relay credentials.
export default {
  async scheduled(_event, env) {
    if (!env.PARSE_DB || !env.FEEDBACK_BUCKET) throw new Error('Missing cleanup bindings');
    const stats = await drainUploads(env.PARSE_DB, env.FEEDBACK_BUCKET, '', Date.now(), 'scheduled');
    if (stats.fileErrors) console.warn('Chat cleanup failures', stats.fileErrors);
  },
};
