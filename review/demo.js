const {campaign} = require('./gate');
const sample = require('./sample.json');
const post = campaign(sample.channel, sample.draft);
const outbox = [];
function simulate(item) {
  outbox.push(item);
  return {id: 'local-1', channel: item.channel};
}

async function run() {
  console.log(sample.book, post.view());
  const change = post.edit(sample.revision);
  console.log('Edited', change);
  console.log('Reviewed', post.decide(change.revision, true));
  console.log('Simulated delivery', await post.deliver(change.revision, simulate));
  await post.deliver(change.revision, simulate);
  console.log('Outbox after retry:', outbox.length);
}
run().catch(error => { console.error(error); process.exitCode = 1; });
