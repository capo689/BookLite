const test = require('node:test');
const assert = require('node:assert/strict');
const {campaign, publicationGate} = require('./gate');

test('pending and rejected drafts never reach delivery', () => {
  const post = campaign('x', 'sample');
  let calls = 0;
  const send = () => calls++;
  assert.throws(() => post.deliver(1, send), /Approval/);
  post.decide(1, false);
  assert.throws(() => post.deliver(1, send), /Approval/);
  assert.equal(calls, 0);
});

test('edits invalidate approval and stale decisions', () => {
  const post = campaign('x', 'draft');
  post.decide(1, true);
  post.edit('change');
  assert.throws(() => post.decide(1, true), /Stale/);
  for (const version of [1, 2]) assert.throws(() => post.deliver(version, assert.fail), /Approval/);
});

test('concurrent retries share one receipt', async () => {
  const post = campaign('x', 'draft');
  post.decide(1, true);
  let calls = 0;
  const deliver = () => post.deliver(1, () => ++calls);
  assert.deepEqual(await Promise.all([deliver(), deliver()]), [1, 1]);
  assert.equal(calls, 1);
});

test('live gate requires an independent decision and refuses duplicate requests', async () => {
  const prompts = [];
  const check = publicationGate(async key => { prompts.push(key); return prompts.length === 2; });
  const body = {text: 'one', approved: true};
  assert.equal(await check('/x', body), false);
  assert.deepEqual(await Promise.all([check('/x', body), check('/x', body)]), [true, false]);
  assert.equal(await check('/x', body), false);
  assert.equal(await check('/x', {text: 'two'}), false);
  assert.equal(await check('/other', body), false);
  assert.equal(prompts.length, 4);
});
