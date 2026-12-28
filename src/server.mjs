import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const ui = fileURLToPath(new URL('../web/', import.meta.url));
export function consoleServer(getManager) {
  const token = randomBytes(32).toString('hex');
  const assets = new Map([
    ['/', [join(ui, 'index.html'), 'text/html; charset=utf-8']],
    ['/panel.js', [join(ui, 'panel.js'), 'text/javascript; charset=utf-8']],
    ['/style.css', [join(ui, 'style.css'), 'text/css; charset=utf-8']],
  ]);
  const server = createServer(async (req, res) => {
    const origin = 'http://127.0.0.1:' + server.address()?.port;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    function reply(status, body) {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    }
    try {
      if (
        'http://' + req.headers.host !== origin ||
        (req.headers.origin && req.headers.origin !== origin)
      )
        return reply(403, { error: 'Local access only.' });
      if (req.method === 'GET' && assets.has(req.url)) {
        const [path, type] = assets.get(req.url);
        res.setHeader('Content-Type', type);
        return res.end(readFileSync(path));
      }
      const billing = req.url === '/billing';
      if (req.method !== 'POST' || (req.url !== '/control' && !billing)) return reply(404, {});
      if (
        req.headers.origin !== origin ||
        req.headers.authorization !== 'Bearer ' + token ||
        req.headers['content-type'] !== 'application/json'
      )
        return reply(403, { error: 'Open the private address printed by the studio.' });
      let body = '';
      req.setEncoding('utf8');
      for await (const piece of req) {
        body += piece;
        if (body.length > (billing ? 525312 : 24000)) return reply(413, { error: 'Request too large.' });
      }
      let data;
      try {
        data = JSON.parse(body);
      } catch {
        return reply(400, { error: 'Invalid request.' });
      }
      if (!data || typeof data.action !== 'string') return reply(400, { error: 'Missing action.' });
      if (billing && data.action !== 'billing')
        return reply(400, { error: 'Expected billing records.' });
      if (data.action !== 'state' && !data.projectId && getManager.projects?.()?.length > 1)
        return reply(400, { error: 'Choose a project first.' });
      const manager = getManager(data.projectId);
      if (!manager) return reply(404, { error: 'Unknown project.' });
      const view = () => ({
        ...manager.view(data.action === 'state' ? data : { tree: data.tree }),
        projects: getManager.projects?.(),
        workspaceRevision: getManager.revision?.(),
      });
      if (data.action === 'state')
        return reply(
          200,
          data.revision === manager.state.revision && data.workspaceRevision === getManager.revision?.()
            ? { unchanged: true }
            : view(),
        );
      if (
        data.revision !== manager.state.revision &&
        ![
          'pauseRolling',
          'stop',
          'stopAll',
          'results',
          'forecast',
          'health',
          'report',
          'completion',
          'stats',
        ].includes(data.action)
      )
        return reply(409, { error: 'Queue changed. Refresh and try again.' });
      const result =
        data.action === 'review' ? manager.review(data.id) : await manager.command(data.action, data);
      reply(200, { state: view(), result });
    } catch (error) {
      reply(400, { error: error.code ? 'Local file unavailable. Check the workspace.' : error.message });
    }
  });
  return { server, token };
}
