'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const net = require('node:net');

const PORT = Number(process.env.PORT || 3000);
const REDIS_HOST = process.env.REDIS_HOST || 'event-bus';
const REDIS_PORT = Number(process.env.REDIS_PORT || 6379);
const EXPECTED_TOKEN = process.env.MESH_POLICY_TOKEN || '';
const ALLOWED_DOMAINS = new Set(['energy.wellsite', 'geotech.subsurface', 'esg.telemetry']);

// Minimal zero-dependency RESP client for Redis Streams and Lists.
function redisCommand(args) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: REDIS_HOST, port: REDIS_PORT });
    socket.setTimeout(3000);

    let buffer = '';
    const encode = (parts) =>
      `*${parts.length}\r\n` +
      parts.map((p) => {
        const s = String(p);
        return `$${Buffer.byteLength(s)}\r\n${s}\r\n`;
      }).join('');

    socket.on('connect', () => {
      socket.write(encode(args));
    });

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      if (buffer.includes('\r\n')) {
        socket.end();
        resolve(buffer.trim());
      }
    });

    socket.on('timeout', () => {
      socket.destroy();
      reject(new Error('Redis command timeout'));
    });

    socket.on('error', (err) => {
      reject(err);
    });
  });
}

const metrics = {
  requestsTotal: { allow: 0, deny: 0, health: 0 },
  transferBytesTotal: 0,
  lastDurationMs: 0,
  activeTransfers: 0,
  startTime: Date.now(),
};

const recentEvents = [];
const MAX_RECENT = 25;
let isShuttingDown = false;

function readJsonBody(req, maxBytes = 16384) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function renderPrometheusMetrics() {
  const uptimeSeconds = ((Date.now() - metrics.startTime) / 1000).toFixed(2);
  return [
    '# HELP mesh403_policy_decisions_total Total zero-trust governance policy decisions.',
    '# TYPE mesh403_policy_decisions_total counter',
    `mesh403_policy_decisions_total{decision="allow"} ${metrics.requestsTotal.allow}`,
    `mesh403_policy_decisions_total{decision="deny"} ${metrics.requestsTotal.deny}`,
    '# HELP mesh403_transfer_bytes_total Total governed payload bytes accepted for delegated transfer.',
    '# TYPE mesh403_transfer_bytes_total counter',
    `mesh403_transfer_bytes_total ${metrics.transferBytesTotal}`,
    '# HELP mesh403_active_transfers Current in-flight delegated transfers.',
    '# TYPE mesh403_active_transfers gauge',
    `mesh403_active_transfers ${metrics.activeTransfers}`,
    '# HELP mesh403_last_policy_eval_ms Last policy evaluation duration in milliseconds.',
    '# TYPE mesh403_last_policy_eval_ms gauge',
    `mesh403_last_policy_eval_ms ${metrics.lastDurationMs}`,
    '# HELP mesh403_gateway_uptime_seconds Gateway process uptime in seconds.',
    '# TYPE mesh403_gateway_uptime_seconds gauge',
    `mesh403_gateway_uptime_seconds ${uptimeSeconds}`,
    '',
  ].join('\n');
}

function safeTokenEquals(provided, expected) {
  if (!provided || !expected) return false;
  const a = Buffer.from(String(provided));
  const b = Buffer.from(String(expected));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const server = http.createServer(async (req, res) => {
  const start = process.hrtime.bigint();
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (url.pathname === '/healthz') {
    metrics.requestsTotal.health += 1;
    return sendJson(res, 200, { status: 'ok', service: 'governance-gateway' });
  }

  if (url.pathname === '/readyz') {
    if (isShuttingDown) {
      return sendJson(res, 503, { status: 'draining' });
    }
    try {
      await redisCommand(['PING']);
      return sendJson(res, 200, { status: 'ready', eventBus: 'connected' });
    } catch (err) {
      return sendJson(res, 503, { status: 'not_ready', reason: err.message });
    }
  }

  if (url.pathname === '/metrics') {
    res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' });
    return res.end(renderPrometheusMetrics());
  }

  if (url.pathname === '/api/events' && req.method === 'GET') {
    let workerReceipts = 0;
    try {
      const resp = await redisCommand(['GET', 'mesh403:worker:processed']);
      const match = resp.match(/\r\n(\d+)/);
      workerReceipts = match ? Number(match[1]) : 0;
    } catch {
      workerReceipts = 0;
    }
    return sendJson(res, 200, {
      metrics: {
        allowed: metrics.requestsTotal.allow,
        denied: metrics.requestsTotal.deny,
        workerProcessed: workerReceipts,
        transferBytes: metrics.transferBytesTotal,
      },
      events: recentEvents,
    });
  }

  if (url.pathname === '/api/exchange' && req.method === 'POST') {
    metrics.activeTransfers += 1;
    try {
      const body = await readJsonBody(req);
      const token = req.headers['x-mesh-token'] || body.token || '';
      const domain = typeof body.domain === 'string' ? body.domain.trim() : '';
      const dataset = typeof body.dataset === 'string' ? body.dataset.trim() : 'unnamed-product';
      const payloadSizeKb = Number.isFinite(Number(body.payloadSizeKb))
        ? Math.max(1, Math.min(10240, Number(body.payloadSizeKb)))
        : 256;

      const traceId = `tr-${crypto.randomBytes(6).toString('hex')}`;
      const timestamp = new Date().toISOString();
      const tokenValid = safeTokenEquals(token, EXPECTED_TOKEN);
      const domainValid = ALLOWED_DOMAINS.has(domain);

      const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
      metrics.lastDurationMs = Number(durationMs.toFixed(2));

      if (!tokenValid || !domainValid) {
        metrics.requestsTotal.deny += 1;
        const reason = !tokenValid
          ? 'Blocked: invalid access token (HTTP 403)'
          : `Blocked: team "${domain || 'empty'}" is not allowed to share data`;

        const event = {
          traceId,
          timestamp,
          decision: 'DENY',
          httpStatus: 403,
          domain: domain || 'unknown',
          dataset,
          sha256: null,
          reason,
          workerStatus: 'stopped_at_gateway',
        };
        recentEvents.unshift(event);
        if (recentEvents.length > MAX_RECENT) recentEvents.pop();

        return sendJson(res, 403, event);
      }

      const digest = crypto
        .createHash('sha256')
        .update(`${traceId}:${domain}:${dataset}:${timestamp}`)
        .digest('hex');

      const eventRecord = {
        traceId,
        timestamp,
        decision: 'ALLOW',
        httpStatus: 202,
        domain,
        dataset,
        payloadSizeKb,
        sha256: digest.slice(0, 16),
        reason: 'Approved: token and team are valid. Sent to Redis queue for the transfer worker.',
        workerStatus: 'sent_to_worker',
      };

      await redisCommand([
        'RPUSH',
        'mesh403:transfer_queue',
        JSON.stringify({ traceId, domain, dataset, payloadSizeKb, sha256: digest }),
      ]);

      metrics.requestsTotal.allow += 1;
      metrics.transferBytesTotal += payloadSizeKb * 1024;
      recentEvents.unshift(eventRecord);
      if (recentEvents.length > MAX_RECENT) recentEvents.pop();

      return sendJson(res, 202, eventRecord);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    } finally {
      metrics.activeTransfers = Math.max(0, metrics.activeTransfers - 1);
    }
  }

  return sendJson(res, 404, { error: 'Route not found' });
});

function gracefulShutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  process.stdout.write(JSON.stringify({ level: 'info', msg: 'Graceful drain started', signal }) + '\n');
  server.close(() => {
    process.stdout.write(JSON.stringify({ level: 'info', msg: 'HTTP server closed cleanly' }) + '\n');
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

server.listen(PORT, '0.0.0.0', () => {
  process.stdout.write(
    JSON.stringify({ level: 'info', service: 'governance-gateway', port: PORT }) + '\n'
  );
});
