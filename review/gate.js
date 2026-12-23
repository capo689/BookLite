'use strict';

// One campaign item, one destination. Revisions belong to this instance only.
function campaign(channel, draft) {
  let revision = 1;
  let status = 'pending';
  let receipt;
  const view = () => ({channel, draft, revision, status});
  return {
    view,
    edit(text) {
      if (receipt || !text?.trim()) throw Error('Cannot edit');
      draft = text;
      revision++;
      status = 'pending';
      return view();
    },
    decide(version, approved) {
      if (version !== revision || status !== 'pending') throw Error('Stale decision');
      status = approved === true ? 'approved' : 'rejected';
      return view();
    },
    deliver(version, send) {
      if (version !== revision || status !== 'approved') throw Error('Approval required');
      // Record the promise before invoking the adapter, including uncertain failures.
      return receipt ??= Promise.resolve().then(() => send(view()));
    }
  };
}

// The dashboard is an untrusted requester. Approval comes from the local terminal.
// Reserve the exact payload before handing it to any external publishing adapter.
function publicationGate(confirm) {
  const attempted = new Set();
  let reviewing = false;
  return async (path, body) => {
    const key = JSON.stringify([path, body]);
    if (reviewing || attempted.has(key)) return false;
    reviewing = true;
    try {
      if (await confirm(key) !== true) return false;
      attempted.add(key);
      return true;
    } finally {
      reviewing = false;
    }
  };
}

module.exports = {campaign, publicationGate};
