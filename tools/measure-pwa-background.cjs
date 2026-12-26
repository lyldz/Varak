const { execFileSync, spawn } = require('node:child_process');
const { mkdtemp, readFile, readdir, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { once } = require('node:events');
const { chromium } = require('playwright');
const { serveVarak } = require('../tests/support/web-server');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  if (!process.argv[2]) throw new Error('Usage: node tools/measure-pwa-background.cjs /path/to/baseline');
  const scratch = await mkdtemp(join(tmpdir(), 'varak-bg-'));
  const profile = join(scratch, 'profile');
  const booksDir = join(scratch, 'books');
  execFileSync('python3', [join(__dirname, '../tests/support/make-epubs.py'), booksDir, '36']);
  const books = (await readdir(booksDir)).sort().map(name => join(booksDir, name));
  const server = await serveVarak(resolve(process.argv[2]));
  const proc = spawn(chromium.executablePath(), ['--no-sandbox', '--no-first-run',
    '--no-default-browser-check', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
    '--user-data-dir=' + profile, 'about:blank'],
  { stdio: 'ignore' });
  const listeners = new Map();
  let ws;
  try {
    let port;
    for (let n = 0; n < 50 && !port; n++) {
      port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0];
      if (!port) await wait(100);
    }
    if (!port) throw new Error('Chromium did not expose a DevTools port');
    const { webSocketDebuggerUrl } = await (await fetch('http://127.0.0.1:' + port + '/json/version')).json();
    ws = new WebSocket(webSocketDebuggerUrl);
    await new Promise(resolve => ws.addEventListener('open', resolve, { once: true }));
    let id = 0;
    const requests = [];
    let observing = false;
    ws.addEventListener('message', event => {
      const msg = JSON.parse(event.data);
      if (observing && msg.method === 'Network.requestWillBeSent') requests.push(msg.params.request.url);
      listeners.get(msg.id)?.(msg);
    });
    const call = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const nextId = ++id;
      listeners.set(nextId, msg => {
        listeners.delete(nextId);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      });
      ws.send(JSON.stringify({ id: nextId, method, params, sessionId }));
    });

    const { targetId } = (await call('Target.getTargets')).targetInfos.find(t => t.type === 'page');
    const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params) => call(method, params, sessionId);
    const evaluate = async expression => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true });
      if (exceptionDetails) throw new Error(JSON.stringify(exceptionDetails));
      return result.value;
    };
    await send('Network.enable');
    await send('Network.setBlockedURLs', { urls: ['https://raw.githubusercontent.com/*'] });
    await send('Page.navigate', { url: server.url });
    for (let n = 0; n < 30; n++) {
      if (await evaluate('Boolean(document.querySelector("#emptyAddBtn") && navigator.serviceWorker.controller)').catch(() => false)) break;
      await wait(200);
    }
    const { root: { nodeId } } = await send('DOM.getDocument');
    const input = await send('DOM.querySelector', { nodeId, selector: '#file' });
    await send('DOM.setFileInputFiles', { nodeId: input.nodeId, files: books });
    for (let n = 0; n < 30; n++) {
      if (await evaluate(`document.querySelectorAll('#hShelf [data-fk]').length === ${books.length}`)) break;
      await wait(200);
    }
    await evaluate("document.querySelector('button[data-p=lib]').click()");
    await evaluate("[...document.querySelectorAll('#hShelf [data-fk]')].find(el => el._book.title === 'Varak Test 01').click()");
    for (let n = 0; n < 30; n++) {
      if (await evaluate('Boolean(cur && locReady)')) break;
      await wait(200);
    }
    if (!await evaluate('Boolean(cur && locReady)')) throw new Error('Book failed to open');
    await send('Performance.enable');
    const tasks = async () => (await send('Performance.getMetrics')).metrics.find(metric => metric.name === 'TaskDuration').value;
    const cover = await call('Target.createTarget', { url: 'about:blank' });
    await call('Target.activateTarget', { targetId: cover.targetId });
    await wait(300);
    const initial = await evaluate('document.visibilityState');
    if (initial !== 'hidden') throw new Error('Could not hide browser tab');
    const start = await tasks();
    observing = true;
    await wait(65000);
    observing = false;
    console.log(JSON.stringify({ initial, final: await evaluate('document.visibilityState'), requests,
      seconds: 65, taskMs: Math.round(((await tasks()) - start) * 1000) }));
  } finally {
    ws?.close();
    proc.kill();
    await Promise.race([once(proc, 'exit'), wait(5000)]);
    await server.close();
    await rm(scratch, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
