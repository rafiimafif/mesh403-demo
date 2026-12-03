'use strict';

const http = require('node:http');
const net = require('node:net');

const METRICS_PORT = Number(process.env.METRICS_PORT || 3001);
const REDIS_HOST = process.env.REDIS_HOST || 'event-bus';
const REDIS_PORT = Number(process.env.REDIS_PORT || 6379);

let processedTotal = 0;
let queueErrorsTotal = 0;
let isShuttingDown = false;
let inFlight = false;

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

    socket.on('connect', () => socket.write(encode(args)));
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      if (buffer.includes('\r\n')) {
        socket.end();
        resolve(buffer);
      }
    });
    socket.on('timeout', () => {
      socket.destroy();
      reject(new Error('Redis timeout'));
    });
    socket.on('error', reject);
  });
}

async function pollQueue() {
  if (isShuttingDown || inFlight) return;
  inFlight = true;
  try {
    const raw = await redisCommand(['LPOP', 'mesh403:transfer_queue']);
    if (raw && !raw.startsWith('$-1')) {
      const lines = raw.split('\r\n');
      const payloadLine = lines[1];
      if (payloadLine) {
        const job = JSON.parse(payloadLine);
        await redisCommand(['INCR', 'mesh403:worker:processed']);
        processedTotal += 1;
        process.stdout.write(
          JSON.stringify({
            level: 'info',
            service: 'transfer-worker',
            event: 'delegated_transfer_verified',
            traceId: job.traceId,
            domain: job.domain,
            sha256: job.sha256 ? job.sha256.slice(0, 16) : null,
          }) + '\n'
        );
      }
    }
  } catch (err) {
    queueErrorsTotal += 1;
    process.stderr.write(
      JSON.stringify({ level: 'warn', service: 'transfer-worker', msg: err.message }) + '\n'
    );
  } finally {
    inFlight = false;
  }
}

const pollTimer = setInterval(pollQueue, 1000);

const metricsServer = http.createServer((req, res) => {
  if (req.url === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ status: 'ok', service: 'transfer-worker' }));
  }
  if (req.url === '/metrics') {
    const body = [
      '# HELP mesh403_worker_processed_total Delegated file transfers completed by worker node.',
      '# TYPE mesh403_worker_processed_total counter',
      `mesh403_worker_processed_total ${processedTotal}`,
      '# HELP mesh403_worker_errors_total Event bus polling errors on worker node.',
      '# TYPE mesh403_worker_errors_total counter',
      `mesh403_worker_errors_total ${queueErrorsTotal}`,
      '',
    ].join('\n');
    res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' });
    return res.end(body);
  }
  res.writeHead(404);
  res.end('Not found');
});

function shutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  clearInterval(pollTimer);
  process.stdout.write(JSON.stringify({ level: 'info', msg: 'Worker draining in-flight transfers', signal }) + '\n');
  const waitFinish = setInterval(() => {
    if (!inFlight) {
      clearInterval(waitFinish);
      metricsServer.close(() => process.exit(0));
    }
  }, 100);
  setTimeout(() => process.exit(1), 8000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

metricsServer.listen(METRICS_PORT, '0.0.0.0', () => {
  process.stdout.write(
    JSON.stringify({ level: 'info', service: 'transfer-worker', metricsPort: METRICS_PORT }) + '\n'
  );
});
