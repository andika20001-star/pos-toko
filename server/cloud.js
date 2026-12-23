// Cloud tiruan untuk menguji sinkron server toko. Bukan server produksi.
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { fold, rp } from '../web/core.js';

export function createCloud({ file = ':memory:', key = '' } = {}) {
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY, server_id TEXT NOT NULL, body TEXT NOT NULL)');
  const add = db.prepare('INSERT OR IGNORE INTO events VALUES(?,?,?)'), all = db.prepare('SELECT body FROM events ORDER BY rowid');
  const events = () => all.all().map(r => JSON.parse(r.body));
  const server = http.createServer(async (req, res) => {
    try {
      if (req.url === '/ingest' && req.method === 'POST') {
        if (req.headers.authorization !== `Bearer ${key}`) { res.writeHead(401); return res.end(); }
        const { serverId, events: es } = await new Response(req).json();
        db.exec('BEGIN'); try { for (const e of es) add.run(e.id, serverId, JSON.stringify(e)); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
        res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"ok":true}');
      }
      const os = [...fold(events()).orders.values()];
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(`Order di cloud: ${os.length}\nTotal dibayar: ${rp(os.reduce((a, o) => a + o.paid, 0))}\n`);
    } catch { if (!res.headersSent) res.writeHead(400); res.end(); }
  });
  return { server, events, listen: (p = 0, h = '127.0.0.1') => new Promise((ok, no) => { server.once('error', no); server.listen(p, h, () => ok(server.address().port)); }), close: async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); } };
}
