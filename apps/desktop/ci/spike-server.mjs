// CI only: the local pages apps/desktop/ci/windows-spike.ps1 points the self-test at, and a log of what the page saw.
// Usage: node spike-server.mjs <port> <log-file>
import { appendFileSync } from 'node:fs';
import { createServer } from 'node:http';

const [port, logFile] = process.argv.slice(2);
const PRINT_PAGE = `<!doctype html><meta charset="utf-8"><title>print test</title>
<style>@page { margin: 0 } @media screen { #paper { display: none } } @media print { #screen { display: none } }</style>
<div id="screen">on screen only</div><div id="paper">PRINT ONLY: a receipt</div>
<script>
const log = (e) => fetch('/log?e=' + encodeURIComponent(location.search + ' ' + e));
addEventListener('beforeprint', () => log('beforeprint'));
addEventListener('afterprint', () => log('afterprint'));
setTimeout(() => { const w = window.open('/__ecms_desktop/print?paper=80mm'); log('open returned ' + (w === null ? 'null' : 'a window')); }, 500);
</script>`;

createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const html = (status, body) => {
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
    res.end(body);
  };
  if (url.pathname === '/log') {
    appendFileSync(logFile, `${url.searchParams.get('e')}\n`);
    return html(200, 'ok');
  }
  if (url.pathname === '/print.html') return html(200, PRINT_PAGE);
  if (url.pathname === '/http502') return html(502, '<h1>502 from the spike server</h1>');
  if (url.pathname === '/http404') return html(404, '<h1>404 from the spike server</h1>');
  return html(200, `<!doctype html><title>ok</title><p>ok ${url.pathname}</p>`);
}).listen(Number(port), '127.0.0.1');
