import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import next from 'next';

// Verify the built application without a remote Supabase project.
process.env.NODE_ENV = 'production';
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:1';
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'local-placeholder';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'local-placeholder';
process.env.RESEND_API_KEY = 're_local_placeholder';

const hostname = '127.0.0.1';
let handler;
const server = http.createServer((request, response) => handler(request, response));
server.listen(0, hostname);
await once(server, 'listening');
const { port } = server.address();
const baseUrl = `http://${hostname}:${port}`;
const app = next({ dev: false, hostname, port });

try {
  await app.prepare();
  handler = app.getRequestHandler();
  const login = await fetch(`${baseUrl}/login`, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
  assert.equal(login.status, 200);
  await login.body?.cancel();

  const protectedRoutes = ['/dashboard', '/my-checkin', '/my-schedule', '/attendance', '/coach-attendance', '/payroll', '/payroll/periods', '/my-earnings', '/settings/data'];
  for (const route of protectedRoutes) {
    const response = await fetch(`${baseUrl}${route}`, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
    assert.equal(response.status, 307, route);
    assert.equal(new URL(response.headers.get('location'), baseUrl).pathname, '/login', route);
    await response.body?.cancel();
  }
  for (const route of ['/venues', '/classes']) {
    const response = await fetch(`${baseUrl}${route}`, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
    assert.equal(response.status, 307, route);
    assert.equal(new URL(response.headers.get('location'), baseUrl).pathname, '/training', route);
    await response.body?.cancel();
  }
  for (const method of ['GET', 'POST', 'DELETE']) {
    const assistant = await fetch(`${baseUrl}/api/assistant`, { method, signal: AbortSignal.timeout(10_000) });
    assert.equal(assistant.status, 401, method);
    assert.match((await assistant.json()).error, /đăng nhập/);
  }
  console.log(`Login, ${protectedRoutes.length} protected routes and two legacy redirects passed.`);
} finally {
  server.close();
  server.closeAllConnections();
  await app.close();
}
