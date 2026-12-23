'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const https = require('node:https');
const {Readable} = require('node:stream');

// Exercise the server handler without opening a socket or sending provider calls.
test('all four live adapter routes reject unapproved requests', async t => {
  const outbound = t.mock.method(https, 'request', () => { throw Error('Outbound call'); });
  let handle;
  t.mock.method(http, 'createServer', listener => {
    handle = listener;
    return {listen(port, host) { assert.equal(host, '127.0.0.1'); }};
  });
  process.env.BOOKLITE_LIVE_POSTS = 'false';
  require('../server');
  for (const provider of ['x', 'reddit', 'facebook', 'instagram']) {
    const req = Readable.from([JSON.stringify({message:'local only', approved:true})]);
    req.method = 'POST';
    req.url = '/api/' + provider + '/post';
    req.headers = {host:'localhost:3100', origin:'http://localhost:3100'};
    let status;
    await handle(req, {setHeader() {}, writeHead(code) {status=code;}, end() {}});
    assert.equal(status, 403, provider);
  }
  assert.equal(outbound.mock.callCount(), 0);
});
