// A tiny items page. ArrowDown moves the focused item and saves the order.
// BROKEN_SAVE=1 saves the order from before the move.
import fs from 'node:fs';
import http from 'node:http';

const PORT = Number(process.env.PORT);
if (!PORT) throw new Error('PORT is required');
const brokenSave = process.env.BROKEN_SAVE === '1';
const reorderSource = fs.readFileSync(new URL('./reorder.mjs', import.meta.url), 'utf8');
let saved = ['a', 'b', 'c'];

const itemsPage = (saveBeforeMove) => `<!doctype html><html><body><h1>Items</h1>
<ul id="items">
<li tabindex="0" data-id="a">Apple</li>
<li tabindex="0" data-id="b">Banana</li>
<li tabindex="0" data-id="c">Cherry</li>
</ul>
<script type="module">
import { moveItem } from '/reorder.mjs';
const brokenSave = ${saveBeforeMove};
const list = document.getElementById('items');
const nodes = new Map([...list.children].map((node) => [node.dataset.id, node]));
let order = ['a', 'b', 'c'];
list.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowDown') return;
  const id = event.target.dataset.id;
  const next = moveItem(order, id, 1);
  const toSave = brokenSave ? order : next;
  order = next;
  for (const item of order) list.append(nodes.get(item));
  event.target.focus();
  fetch('/order', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(toSave) });
});
</script></body></html>`;

http.createServer((req, res) => {
  if (req.url === '/health') return res.end('ok');
  if (req.url === '/items') {
    res.setHeader('content-type', 'text/html');
    return res.end(itemsPage(brokenSave));
  }
  if (req.url === '/reorder.mjs') {
    res.setHeader('content-type', 'text/javascript');
    return res.end(reorderSource);
  }
  if (req.url !== '/order') return res.writeHead(404).end('not found');
  if (req.method === 'GET') {
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify(saved));
  }
  if (req.method !== 'POST') return res.writeHead(405).end();
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    saved = JSON.parse(body);
    res.writeHead(204).end();
  });
}).listen(PORT, '127.0.0.1');
