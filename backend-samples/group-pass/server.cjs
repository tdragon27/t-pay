const { createServer } = require('node:http');
const { createReadStream, mkdirSync, statSync } = require('node:fs');
const path = require('node:path');
const { getAddress, recoverMessageAddress } = require('viem');
const { createChain, parseGroupReceipt, parsePaymentReceipt } = require('./chain.cjs');
const { openStore, publicGroup } = require('./store.cjs');

const hashPattern = /^0x[0-9a-fA-F]{64}$/;
const tokenPattern = /^[0-9a-f]{48}$/;
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
  '.lottie': 'application/zip',
};

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}
function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}
async function readBody(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) fail(415, 'JSON is required.');
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 4096) fail(413, 'Request too large.');
  }
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || Array.isArray(data)) fail(400, 'Invalid request.');
    return data;
  } catch {
    fail(400, 'Invalid JSON.');
  }
}
function addressValue(value) {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(value))
    fail(400, 'Enter a valid wallet address.');
  return getAddress(value).toLowerCase();
}
function hashValue(value) {
  if (typeof value !== 'string' || !hashPattern.test(value)) fail(400, 'Enter a valid transaction hash.');
  return value.toLowerCase();
}

function makeServer({ store, chain, site, staticDir, allowedOrigins = [] }) {
  const origin = new URL(site).origin;
  const origins = new Set([origin, ...allowedOrigins]);
  const settlement = require('./settlement.cjs').createSettlement(chain.client);
  const sponsorship = require('./sponsor.cjs').createSponsor(store, chain, settlement, fail);
  const refreshJobs = new Map();
  const limits = new Map();
  function authMessage(address, nonce, requestSite) {
    return `T Pay Group Pass\nSign in to ${requestSite} on Arc Testnet (5042002).\nThis signature does not move funds.\nWallet: ${address}\nNonce: ${nonce}`;
  }
  function requireAddress(req) {
    const token = /^Bearer ([0-9a-f]{48})$/.exec(req.headers.authorization ?? '')?.[1];
    const address = token && store.getSession(token, Date.now());
    if (!address) fail(401, 'Connect and verify your wallet again.');
    return address;
  }
  function refresh(group) {
    const previous = refreshJobs.get(group.id);
    if (previous && Date.now() - previous.at < 12_000) return;
    if (refreshJobs.size > 300)
      for (const [key, job] of refreshJobs) {
        if (Date.now() - job.at > 12_000) refreshJobs.delete(key);
      }
    if (refreshJobs.size > 300 || (previous && !previous.finished)) return;
    const job = { at: Date.now(), finished: false };
    refreshJobs.set(group.id, job);
    void (async () => {
      try {
        await chain.verifyChain();
        const seats = store.getSeats(group.id);
        for (const seat of seats.filter((s) => s.until_ms && !s.confirmed))
          await settlement.reconcile(store, seat);
        // Bound background recovery traffic even for large groups.
        const unpaid = seats.filter((row) => !row.payer);
        const start = previous?.cursor % unpaid.length || 0;
        const scan = unpaid.slice(start).concat(unpaid.slice(0, start)).slice(0, 5);
        job.cursor = start + scan.length;
        for (const seat of scan) {
          const found = await chain.discover(group, seat);
          if (found) store.recordPayment(group.id, seat.invoice_id, found);
        }
      } catch {
        /* A later receipt submission or refresh can retry an unavailable RPC. */
      } finally {
        job.finished = true;
      }
    })();
  }
  function response(group, address) {
    return publicGroup(group, store.getSeats(group.id), address);
  }
  async function api(req, res, pathname) {
    const requestOrigin = req.headers.origin;
    if (requestOrigin && !origins.has(requestOrigin)) fail(403, 'This app origin is not allowed.');
    if (requestOrigin) res.setHeader('Access-Control-Allow-Origin', requestOrigin);
    const scheme = new URL(origin).protocol;
    const hostOrigin = `${scheme}//${req.headers.host}`;
    const requestSite = requestOrigin || (origins.has(hostOrigin) ? hostOrigin : origin);
    res.setHeader('Vary', 'Origin');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      });
      res.end();
      return;
    }
    const now = Date.now();
    const ip = req.socket.remoteAddress;
    if (limits.size > 500) for (const [key, value] of limits) if (value.reset < now) limits.delete(key);
    const usage = limits.get(ip);
    if (!usage || usage.reset < now) limits.set(ip, { count: 1, reset: now + 60_000 });
    else if (++usage.count > 180) fail(429, 'Too many requests. Try again in a minute.');
    if (req.method === 'GET' && pathname === '/api/group-pass/health')
      return json(res, 200, { chainId: 5042002, site: origin });
    if (req.method === 'POST' && pathname === '/api/group-pass/challenge') {
      const address = addressValue((await readBody(req)).address);
      const nonce = store.challenge(address, now);
      return json(res, 200, { nonce, message: authMessage(address, nonce, requestSite) });
    }
    if (req.method === 'POST' && pathname === '/api/group-pass/session') {
      const { nonce, signature } = await readBody(req);
      if (
        typeof nonce !== 'string' ||
        !tokenPattern.test(nonce) ||
        typeof signature !== 'string' ||
        !/^0x[0-9a-fA-F]{130}$/.test(signature)
      )
        fail(400, 'Invalid wallet proof.');
      const address = store.getChallenge(nonce, now);
      if (!address) fail(401, 'The sign-in request has expired or was already used.');
      let signer;
      try {
        signer = await recoverMessageAddress({
          message: authMessage(address, nonce, requestSite),
          signature,
        });
      } catch {
        fail(401, 'Wallet signature could not be verified.');
      }
      if (signer.toLowerCase() !== address || !store.takeChallenge(nonce, address, Date.now()))
        fail(401, 'Wallet signature could not be verified.');
      return json(res, 200, { token: store.addSession(address, Date.now()), address });
    }
    if (pathname === '/api/group-pass/tickets' && req.method === 'GET')
      return json(res, 200, store.listTickets(requireAddress(req)));
    if (pathname === '/api/group-pass/groups' && req.method === 'GET')
      return json(res, 200, store.listOwn(requireAddress(req)));
    if (pathname === '/api/group-pass/groups' && req.method === 'POST') {
      const organizer = requireAddress(req);
      const hash = hashValue((await readBody(req)).hash);
      await chain.verifyChain();
      const found = await chain.receipt(hash);
      if (!found) fail(409, 'Creation is still pending on Arc. Refresh this same hash in a moment.');
      const group = parseGroupReceipt(found, organizer);
      if (!group) fail(400, 'This transaction does not contain a valid Group Pass created by your wallet.');
      store.publish(group);
      return json(res, 200, response(store.getGroup(hash), organizer));
    }
    const match =
      /^\/api\/group-pass\/groups\/(0x[0-9a-fA-F]{64})(?:\/(payment|check-in|consent|refund|sponsor))?$/.exec(
        pathname,
      );
    if (!match) fail(404, 'Group Pass endpoint not found.');
    const id = match[1].toLowerCase();
    const group = store.getGroup(id);
    if (!group) fail(404, 'Group Pass not found. Check the link with the organizer.');
    if (!match[2] && req.method === 'GET') {
      const address = req.headers.authorization ? requireAddress(req) : undefined;
      refresh(group);
      return json(res, 200, response(group, address));
    }
    if (req.method !== 'POST') fail(405, 'Method not allowed.');
    const wallet = requireAddress(req);
    const data = await readBody(req);
    if (match[2] === 'sponsor') return json(res, 200, await sponsorship(group, wallet, data));
    if (match[2] === 'payment') {
      if (typeof data.invoiceId !== 'string' || !/^\d{1,78}$/.test(data.invoiceId))
        fail(400, 'Invalid seat.');
      const seat = store.getSeat(id, data.invoiceId);
      if (!seat) fail(404, 'Seat not found in this group.');
      if (seat.payer) {
        if (seat.payer !== wallet) fail(409, 'This seat was paid by a different wallet.');
        return json(res, 200, response(group, wallet));
      }
      await chain.verifyChain();
      const found = data.hash ? await chain.receipt(hashValue(data.hash)) : null;
      if (data.hash && !found) fail(409, 'The transaction is still pending. Verify it again in a moment.');
      const proof = found
        ? parsePaymentReceipt(found, group, seat, wallet)
        : await chain.discover(group, seat);
      if (!proof || proof.payer !== wallet)
        fail(409, 'No confirmed payment from this wallet matches this seat.');
      const updated = store.recordPayment(id, seat.invoice_id, proof);
      if (updated.payer !== wallet) fail(409, 'This seat was paid by a different wallet.');
      return json(res, 200, response(group, wallet));
    }
    if (match[2] === 'consent') {
      if (
        typeof data.invoiceId !== 'string' ||
        !/^[0-9a-f]{64}$/.test(data.nonce) ||
        typeof data.approve !== 'boolean' ||
        !store.consent(id, data.invoiceId, wallet, data.nonce, data.approve, now)
      )
        fail(409, 'This scan expired or is no longer available.');
      return json(res, 200, { accepted: data.approve });
    }
    if (match[2] === 'refund') {
      if (typeof data.invoiceId !== 'string') fail(400, 'Invalid invoice.');
      if (data.hash) hashValue(data.hash);
      await chain.verifyChain();
      return json(res, 200, await settlement.refund(store, group, wallet, data, fail));
    }
    if (match[2] === 'check-in') {
      if (typeof data.code !== 'string') fail(400, 'Enter a check-in code.');
      if (data.key !== undefined && (typeof data.key !== 'string' || !tokenPattern.test(data.key)))
        fail(400, 'Invalid scan.');
      const result = store.checkIn(id, data.code, wallet, data.key);
      if (result.status === 'closed') fail(409, 'Check-in has closed.');
      if (result.status === 'refund') fail(409, 'Do not admit: refund pending or complete.');
      if (result.status === 'busy')
        fail(409, 'Do not admit. Another scan is pending or this request expired.');
      if (result.status === 'forbidden') fail(403, 'Only the organizer can check in this group.');
      if (result.status === 'invalid') fail(400, 'This code is invalid for the selected group.');
      return json(res, 200, result);
    }
    fail(405, 'Method not allowed.');
  }
  function staticFile(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') fail(405, 'Method not allowed.');
    if (!staticDir) fail(404, 'The web preview has not been built. Run the Group Pass web export first.');
    const root = path.resolve(staticDir);
    let file = path.resolve(root, `.${decodeURIComponent(pathname)}`);
    if (file !== root && !file.startsWith(root + path.sep)) fail(404, 'Page not found.');
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) {
      if (path.extname(file)) fail(404, 'File not found.');
      file = path.join(root, 'index.html');
    }
    if (!statSync(file, { throwIfNoEntry: false })?.isFile())
      fail(404, 'The web preview has not been built.');
    res.writeHead(200, {
      'Content-Type': mime[path.extname(file)] ?? 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    if (req.method === 'HEAD') res.end();
    else
      createReadStream(file)
        .on('error', () => res.destroy())
        .pipe(res);
  }
  return createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    try {
      const pathname = new URL(req.url, origin).pathname;
      if (pathname.startsWith('/api/')) await api(req, res, pathname);
      else staticFile(req, res, pathname);
    } catch (error) {
      if (!res.headersSent)
        json(res, error.status ?? 503, {
          error: error.status
            ? error.message
            : 'Group Pass could not reach its data or Arc Testnet. Try again.',
        });
      else res.destroy();
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.TPAY_GROUP_PORT || '8094');
  const host = process.env.TPAY_GROUP_HOST || '127.0.0.1';
  const site = process.env.TPAY_GROUP_ORIGIN || `http://localhost:${port}`;
  const root = path.resolve(__dirname, '../..');
  const database = process.env.TPAY_GROUP_DB || path.join(root, '.expo', 'group-pass.sqlite');
  mkdirSync(path.dirname(path.resolve(database)), { recursive: true });
  const store = openStore(database);
  const staticDir = process.env.TPAY_GROUP_WEB_DIR || path.join(root, '.expo', 'group-pass-web');
  const server = makeServer({
    store,
    chain: createChain(),
    site,
    staticDir,
    allowedOrigins: [
      `http://localhost:${port}`,
      `http://127.0.0.1:${port}`,
      ...(process.env.TPAY_GROUP_EXTRA_ORIGINS || '').split(',').filter(Boolean),
    ],
  });
  server.listen(port, host, () => console.log(`T Pay Group Pass (Arc Testnet): ${site}/group-pass`));
}

module.exports = { makeServer };
