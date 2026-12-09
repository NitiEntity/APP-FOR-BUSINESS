// cloud_gateway_service/test_gateway.js
// Automated verification suite for NITI ENTITY Cloud Gateway Relay

const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const TEST_PORT = 8899;
const TEST_WA_TOKEN = 'test_wa_verify_token_12345';
const TEST_FB_SECRET = 'test_meta_app_secret_abc123';
const TEST_SYNC_TOKEN = 'test_cloud_sync_bearer_token_xyz';
const TEST_DATA_DIR = path.join(__dirname, 'test_data');

// Set environment variables before requiring server
process.env.PORT = String(TEST_PORT);
process.env.WA_VERIFY_TOKEN = TEST_WA_TOKEN;
process.env.FB_VERIFY_TOKEN = TEST_WA_TOKEN;
process.env.FB_APP_SECRET = TEST_FB_SECRET;
process.env.CLOUD_SYNC_TOKEN = TEST_SYNC_TOKEN;
process.env.DATA_DIR = TEST_DATA_DIR;

if (fs.existsSync(TEST_DATA_DIR)) {
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
}

// Start server
const { server } = require('./server.js');
server.listen(TEST_PORT, '127.0.0.1');

function createHmacSignature(body, secret) {
  const hmac = crypto.createHmac('sha256', secret);
  return 'sha256=' + hmac.update(body).digest('hex');
}

async function runTests() {
  // Wait 500ms for server to bind
  await new Promise(r => setTimeout(r, 500));
  const baseUrl = `http://127.0.0.1:${TEST_PORT}`;
  console.log(`\n======================================================`);
  console.log(`  STARTING CLOUD GATEWAY VERIFICATION TEST SUITE`);
  console.log(`======================================================\n`);

  let passed = 0;
  let failed = 0;

  function assert(condition, testName, details = '') {
    if (condition) {
      console.log(`  [PASS] ${testName}`);
      passed++;
    } else {
      console.error(`  [FAIL] ${testName} - ${details}`);
      failed++;
    }
  }

  try {
    // 1. Health check
    const healthRes = await fetch(`${baseUrl}/health`);
    const healthJson = await healthRes.json();
    assert(healthRes.status === 200 && healthJson.status === 'healthy', 'Health Check Endpoint', JSON.stringify(healthJson));

    // 2. Webhook GET verification with invalid token
    const invalidGet = await fetch(`${baseUrl}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong_token&hub.challenge=test_chal`);
    assert(invalidGet.status === 403, 'Webhook GET Verification (Invalid Token Rejection)');

    // 3. Webhook GET verification with valid token
    const validGet = await fetch(`${baseUrl}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${TEST_WA_TOKEN}&hub.challenge=CHALLENGE_ACCEPTED_1234`);
    const validGetText = await validGet.text();
    assert(validGet.status === 200 && validGetText === 'CHALLENGE_ACCEPTED_1234', 'Webhook GET Verification (Valid Handshake + Challenge Return)');

    // 4. Inbound WhatsApp message with invalid HMAC signature
    const sampleWaPayload = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{
        id: '594962275285179',
        changes: [{
          value: {
            messaging_product: 'whatsapp',
            metadata: { display_phone_number: '8822380462', phone_number_id: '723999478993445' },
            contacts: [{ profile: { name: 'Pankaj Barman' }, wa_id: '918822380462' }],
            messages: [{
              from: '918822380462',
              id: 'wamid.HBgMOTE4ODIyMzgwNDYyFQIAERgSQjU1RjFBMEY2MjgyQURDOTAA',
              timestamp: String(Math.floor(Date.now() / 1000)),
              text: { body: 'Hello NITI ENTITY, I need a Passport application done' },
              type: 'text'
            }]
          },
          field: 'messages'
        }]
      }]
    });

    const badSigPost = await fetch(`${baseUrl}/api/whatsapp/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hub-signature-256': 'sha256=0000000000000000000000000000000000000000000000000000000000000000'
      },
      body: sampleWaPayload
    });
    assert(badSigPost.status === 401, 'Webhook POST Ingestion (Invalid HMAC Signature Rejection)');

    // 5. Inbound WhatsApp message with valid HMAC signature
    const validSig = createHmacSignature(sampleWaPayload, TEST_FB_SECRET);
    const goodSigPost = await fetch(`${baseUrl}/api/whatsapp/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hub-signature-256': validSig
      },
      body: sampleWaPayload
    });
    const goodSigJson = await goodSigPost.json();
    assert(goodSigPost.status === 200 && goodSigJson.status === 'EVENT_RECEIVED' && goodSigJson.event_id, 'Webhook POST Ingestion (Valid HMAC Signature + Event Buffering)', JSON.stringify(goodSigJson));

    // 6. Outbound pull by unauthenticated caller
    const unauthPull = await fetch(`${baseUrl}/api/cloud-gateway/events`);
    assert(unauthPull.status === 401, 'Cloud Gateway Event Pull (Unauthenticated Caller Rejection)');

    // 7. Outbound pull by authenticated local agent
    const authPull = await fetch(`${baseUrl}/api/cloud-gateway/events?limit=10`, {
      headers: { 'Authorization': `Bearer ${TEST_SYNC_TOKEN}` }
    });
    const pullData = await authPull.json();
    assert(authPull.status === 200 && pullData.count === 1 && pullData.events[0].event_source === 'whatsapp_webhook', 'Cloud Gateway Event Pull (Authenticated Outbound Ingestion Batch)', `Count: ${pullData.count}`);

    const eventId = pullData.events[0].id;

    // 8. Event Acknowledgment by local agent
    const ackRes = await fetch(`${baseUrl}/api/cloud-gateway/ack`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${TEST_SYNC_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ eventIds: [eventId] })
    });
    const ackData = await ackRes.json();
    assert(ackRes.status === 200 && ackData.acknowledged === 1, 'Cloud Gateway Event Acknowledgment (State Update)');

    // 9. Subsequent pull confirms zero unpulled events
    const emptyPull = await fetch(`${baseUrl}/api/cloud-gateway/events?limit=10`, {
      headers: { 'Authorization': `Bearer ${TEST_SYNC_TOKEN}` }
    });
    const emptyData = await emptyPull.json();
    assert(emptyPull.status === 200 && emptyData.count === 0, 'Cloud Gateway Queue Empty Verification (Zero Re-deliveries)');

    // 10. Gateway stats endpoint
    const statsRes = await fetch(`${baseUrl}/api/cloud-gateway/stats`, {
      headers: { 'Authorization': `Bearer ${TEST_SYNC_TOKEN}` }
    });
    const statsData = await statsRes.json();
    assert(statsRes.status === 200 && statsData.processed_count === 1 && statsData.unpulled_count === 0, 'Cloud Gateway Stats & Monitoring Metrics', JSON.stringify(statsData));

  } catch (err) {
    console.error('Fatal test execution error:', err);
    failed++;
  } finally {
    server.close();
    console.log(`\n======================================================`);
    console.log(`  TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
    console.log(`======================================================\n`);
    process.exit(failed > 0 ? 1 : 0);
  }
}

runTests();
