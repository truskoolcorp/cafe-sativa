const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
for(const room of ['stage','gallery']) for(const holdOnly of [false,true]) {
  test(`${room}: global generation enable cannot bypass room hold (${holdOnly?'sole job':'other room progresses'})`,()=>{
    const probe=spawnSync(process.execPath,['tests/content-worker.cjs',`--paid-hold=${room}`,...(holdOnly?['--hold-only']:[])],{encoding:'utf8',timeout:15000});
    assert.equal(probe.status,0,probe.stderr || probe.error?.message || probe.stdout);
  });
}
