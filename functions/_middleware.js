// 所有响应（页面、静态资源、接口）统一加安全头：X-Frame-Options DENY、no-referrer、nosniff、CSP
import { withSecurityHeaders } from '../lib/app.js';
import { ready } from '../lib/chat-release.js';
export async function onRequest(context) {
  const response = withSecurityHeaders(await context.next());
  if (context.env.PARSE_DB && new URL(context.request.url).hostname === 'allfeedback.pages.dev') {
    if (await ready(context.env.PARSE_DB)) response.headers.set('X-Chat-Release', 'schema-v1');
  }
  return response;
}
