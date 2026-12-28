// /api 路由的安全头。静态资源由 Pages 直接返回，同一组策略写在 public/_headers。
import { withSecurityHeaders } from '../lib/app.js';
export async function onRequest(context) {
  return withSecurityHeaders(await context.next());
}
