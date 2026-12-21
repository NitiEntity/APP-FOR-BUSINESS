// localProductionSupervisor.js - High-Availability Windows Process Supervisor
// Manages:
//   1. NITI ENTITY Web Application (server.js on http://127.0.0.1:3300)
//   2. TallyPrime XML Connector (tallyConnectorService.js on http://127.0.0.1:9000)
// Features: Single-instance lock, crash auto-restart, health checks, silent logging, clean shutdown.

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');

const LOGS_DIR = path.join(__dirname, 'logs');
if (!fs.existsSync(LOGS_DIR)) fs.mkdirSync(LOGS_DIR, { recursive: true });

const PID_FILE = path.join(__dirname, 'production_supervisor.pid');
const SUPERVISOR_LOG = path.join(LOGS_DIR, 'supervisor.log');
const SERVER_LOG = path.join(LOGS_DIR, 'server.log');
const CONNECTOR_LOG = path.join(LOGS_DIR, 'connector.log');
const HEALTH_LOG = path.join(LOGS_DIR, 'startup_health.json');

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  try {
    fs.appendFileSync(SUPERVISOR_LOG, line);
  } catch (_) {}
  console.log(msg);
}

// 1. SINGLE-INSTANCE LOCK
function acquireSingleInstanceLock() {
  if (fs.existsSync(PID_FILE)) {
    try {
      const oldPid = parseInt(fs.readFileSync(PID_FILE, 'utf8'), 10);
      if (oldPid && !isNaN(oldPid)) {
        // Check if process is still alive
        try {
          process.kill(oldPid, 0);
          log(`[SUPERVISOR ERROR] Another supervisor instance is already running (PID: ${oldPid}). Exiting to prevent duplicates.`);
          process.exit(0);
        } catch (_) {
          // Stale PID file
          log(`[SUPERVISOR] Removing stale supervisor PID file (${oldPid}).`);
        }
      }
    } catch (_) {}
  }
  fs.writeFileSync(PID_FILE, String(process.pid), 'utf8');
}

function releaseSingleInstanceLock() {
  try {
    if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
  } catch (_) {}
}

// 2. LOCATE NODE EXECUTABLE
function getNodeExecutable() {
  if (process.execPath && fs.existsSync(process.execPath)) return process.execPath;
  const customNode = 'C:\\Users\\Lenovo\\AppData\\Roaming\\Antigravity\\bin\\agy-node.cmd';
  if (fs.existsSync(customNode)) return customNode;
  return 'node';
}

const nodeExe = getNodeExecutable();

// 3. CHILD PROCESS SUPERVISION
let serverProcess = null;
let connectorProcess = null;
let isShuttingDown = false;

const restartCounters = {
  server: { count: 0, firstRestart: Date.now() },
  connector: { count: 0, firstRestart: Date.now() }
};

function checkRateLimitRestart(name) {
  const tracker = restartCounters[name];
  const now = Date.now();
  if (now - tracker.firstRestart > 60000) {
    tracker.count = 0;
    tracker.firstRestart = now;
  }
  tracker.count++;
  if (tracker.count > 6) {
    log(`[SUPERVISOR CRITICAL] ${name} restarted more than 6 times in 60 seconds. Pausing restart for 30s to prevent CPU thrashing.`);
    return false;
  }
  return true;
}

function startServerProcess() {
  if (isShuttingDown) return;
  log('[SUPERVISOR] Launching NITI ENTITY Web Application (server.js)...');

  const serverOut = fs.openSync(SERVER_LOG, 'a');
  const serverErr = fs.openSync(SERVER_LOG, 'a');

  serverProcess = spawn(nodeExe, [path.join(__dirname, 'server.js')], {
    cwd: __dirname,
    env: { ...process.env, PORT: '3300', HOST: '127.0.0.1', NODE_ENV: 'production' },
    stdio: ['ignore', serverOut, serverErr],
    shell: /\.cmd$/i.test(nodeExe),
    detached: false
  });

  log(`[SUPERVISOR] server.js running with PID: ${serverProcess.pid}`);

  serverProcess.on('exit', (code, signal) => {
    log(`[SUPERVISOR] server.js exited (Code: ${code}, Signal: ${signal})`);
    serverProcess = null;
    if (!isShuttingDown) {
      if (checkRateLimitRestart('server')) {
        setTimeout(startServerProcess, 3000);
      } else {
        setTimeout(startServerProcess, 30000);
      }
    }
  });
}

function startConnectorProcess() {
  if (isShuttingDown) return;
  log('[SUPERVISOR] Launching TallyPrime Connector (tallyConnectorService.js)...');

  const connOut = fs.openSync(CONNECTOR_LOG, 'a');
  const connErr = fs.openSync(CONNECTOR_LOG, 'a');

  connectorProcess = spawn(nodeExe, [path.join(__dirname, 'tallyConnectorService.js')], {
    cwd: __dirname,
    env: {
      ...process.env,
      CENTRAL_APP_URL: 'http://127.0.0.1:3300',
      TALLY_URL: 'http://127.0.0.1:9000',
      POLL_INTERVAL_SEC: '5'
    },
    stdio: ['ignore', connOut, connErr],
    shell: /\.cmd$/i.test(nodeExe),
    detached: false
  });

  log(`[SUPERVISOR] tallyConnectorService.js running with PID: ${connectorProcess.pid}`);

  connectorProcess.on('exit', (code, signal) => {
    log(`[SUPERVISOR] tallyConnectorService.js exited (Code: ${code}, Signal: ${signal})`);
    connectorProcess = null;
    if (!isShuttingDown) {
      if (checkRateLimitRestart('connector')) {
        setTimeout(startConnectorProcess, 3000);
      } else {
        setTimeout(startConnectorProcess, 30000);
      }
    }
  });
}

// 4. STARTUP HEALTH CHECK
function checkServerHealth(retries = 15) {
  return new Promise((resolve) => {
    function tryPing(attempt) {
      const req = http.get('http://127.0.0.1:3300/health', (res) => {
        let body = '';
        res.on('data', chunk => body += chunk);
        res.on('end', () => {
          try {
            resolve({ online: true, statusCode: res.statusCode, body: JSON.parse(body) });
          } catch (_) {
            resolve({ online: true, statusCode: res.statusCode, body });
          }
        });
      });

      req.on('error', () => {
        if (attempt < retries) {
          setTimeout(() => tryPing(attempt + 1), 1000);
        } else {
          resolve({ online: false, error: 'Health check timed out after ' + retries + ' attempts' });
        }
      });
      req.setTimeout(2000, () => req.destroy());
    }
    tryPing(1);
  });
}

function checkTallyPort9000() {
  return new Promise((resolve) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: 9000,
      path: '/',
      method: 'POST',
      headers: { 'Content-Type': 'text/xml' },
      timeout: 2000
    }, (res) => {
      resolve({ port_9000_open: true, statusCode: res.statusCode });
    });
    req.on('error', (err) => {
      resolve({ port_9000_open: false, error: err.message });
    });
    req.on('timeout', () => {
      req.destroy();
      resolve({ port_9000_open: false, error: 'Timed out' });
    });
    req.write('<ENVELOPE><HEADER><TALLYREQUEST>Export Data</TALLYREQUEST></HEADER></ENVELOPE>');
    req.end();
  });
}

async function performStartupDiagnostics() {
  log('[SUPERVISOR] Running startup health verification...');
  const appHealth = await checkServerHealth(15);
  const tallyProbe = await checkTallyPort9000();

  const report = {
    timestamp: new Date().toISOString(),
    supervisorPid: process.pid,
    server: {
      pid: serverProcess?.pid || null,
      status: appHealth.online ? 'HEALTHY' : 'UNREACHABLE',
      url: 'http://127.0.0.1:3300',
      healthDetails: appHealth.body || appHealth.error
    },
    tallyConnector: {
      pid: connectorProcess?.pid || null,
      tallyUrl: 'http://127.0.0.1:9000',
      port9000Accessible: tallyProbe.port_9000_open,
      tallyStatus: tallyProbe.port_9000_open ? 'ONLINE' : 'OFFLINE (Waiting for TallyPrime startup)'
    }
  };

  fs.writeFileSync(HEALTH_LOG, JSON.stringify(report, null, 2), 'utf8');
  log(`[SUPERVISOR] Health Diagnostics Complete: Server: ${report.server.status} | Tally Port 9000: ${report.tallyConnector.tallyStatus}`);
}

// 5. CLEAN SHUTDOWN
function shutdownSupervisor(signal = 'SIGINT') {
  if (isShuttingDown) return;
  isShuttingDown = true;
  log(`[SUPERVISOR] Shutting down supervisor cleanly (Signal: ${signal})...`);

  try {
    if (serverProcess && !serverProcess.killed) {
      log(`[SUPERVISOR] Terminating server.js (PID: ${serverProcess.pid})...`);
      serverProcess.kill('SIGTERM');
    }
  } catch (_) {}

  try {
    if (connectorProcess && !connectorProcess.killed) {
      log(`[SUPERVISOR] Terminating tallyConnectorService.js (PID: ${connectorProcess.pid})...`);
      connectorProcess.kill('SIGTERM');
    }
  } catch (_) {}

  setTimeout(() => {
    releaseSingleInstanceLock();
    log('[SUPERVISOR] All child processes terminated. Exiting supervisor.');
    process.exit(0);
  }, 1500);
}

process.on('SIGINT', () => shutdownSupervisor('SIGINT'));
process.on('SIGTERM', () => shutdownSupervisor('SIGTERM'));

// MAIN
acquireSingleInstanceLock();

log('======================================================================');
log('  NITI ENTITY — LOCAL-FIRST PRODUCTION APPLICATION SUPERVISOR');
log(`  Supervisor PID: ${process.pid}`);
log(`  Node Executable: ${nodeExe}`);
log('======================================================================');

startServerProcess();
startConnectorProcess();

setTimeout(performStartupDiagnostics, 3000);
