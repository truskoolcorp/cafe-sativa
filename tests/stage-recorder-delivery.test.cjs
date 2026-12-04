'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { submitRecorderPacket } = require('../scripts/stage-production-recorder.cjs');

const packet = { witnesses: [{ proof: 'fixture-only' }], report: { sessions: [{ sessionRef: 'original' }] } };

test('confirms a lost response by resending identical evidence just once', async () => {
  for (const dropped of [0, 502, 503, 504]) {
    const sent = [];
    let notices = 0;
    const state = await submitRecorderPacket(packet, async body => {
      sent.push(body);
      return sent.length === 1 ? { status: dropped } : { status: 200, state: 'already_recorded' };
    }, async () => { notices++; });
    assert.equal(state, 'already_recorded');
    assert.equal(notices, 1);
    assert.deepEqual(sent, [JSON.stringify(packet), JSON.stringify(packet)]);
  }
});

test('accepts an exact success receipt without retrying', async () => {
  const send = async () => ({ status: 201, state: 'recorded' });
  assert.equal(await submitRecorderPacket(packet, send, assert.fail), 'recorded');
});

test('does not resubmit held, unauthorized, missing, or malformed confirmations', async () => {
  for (const result of [{ status: 409 }, { status: 401 }, { status: 403 }, { status: 404 }, { status: 429 },
    { status: 201 }, { status: 200, state: 'recorded' }]) {
    let attempts = 0;
    await assert.rejects(submitRecorderPacket(packet, async () => { attempts++; return result; }, assert.fail),
      /did not confirm|held the playback evidence/);
    assert.equal(attempts, 1);
  }
});

test('stops and leaves evidence unconfirmed after two dropped responses', async () => {
  let attempts = 0, notices = 0;
  await assert.rejects(submitRecorderPacket(packet, async () => { attempts++; return { status: 0 }; },
    async () => { notices++; }), /did not confirm/);
  assert.equal(attempts, 2);
  assert.equal(notices, 1);
});
