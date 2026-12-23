# BookLite

**Local Node.js dashboard for a single book campaign** · [Dashboard preview](https://adamcagle.com/project-previews/index.html?project=booklite) · [Review tests](review/gate.test.js)

A draft can look ready and still be wrong. I built BookLite to put a decision between the draft and the channel where readers will see it. The offline example lets you inspect that decision without connecting an account.

## Try a campaign offline

From a clean checkout with Node.js 24 and npm, run these commands. No install, provider keys or network requests are needed for the example.

```sh
npm run demo
npm test
```

[The Light at Pier Seven](review/sample.json) is fictional. The saved draft and editorial change are handwritten stand-ins for a model response and a reviewer edit. The [demo](review/demo.js) loads only the local fixture and [review logic](review/gate.js).

| Decision | What changes |
| --- | --- |
| Propose | Draft 1 is pending. An attempt to deliver it fails. |
| Edit | Draft 2 replaces a generic invitation with a detail from the story. Any prior approval expires. |
| Approve | Only the reviewed revision can enter the simulated outbox. |
| Retry | The same revision returns the same receipt. The console prints `Outbox after retry: 1`. |

The tests cover rejection, stale decisions, concurrent retries and attempts to supply an approval in a request body. Restart the demo to clear the in-memory outbox. After installing dependencies, run `node --test review/routes.integration.js` to exercise all four server posting routes with network calls intercepted.

## Dashboard and providers

Run `npm ci` and `npm start` for the [dashboard](claw-booklite.html) and [local server](server.js). Open http://localhost:3100 in a browser. Stop the server with Ctrl+C. Keep the server local. External services may charge for use. Leave [.env.example](.env.example) unchanged for offline review.

| Channel | Adapter capabilities |
| --- | --- |
| Reddit | Read and submit posts |
| X | Post text or a thread |
| Facebook | Read insights and publish |
| Instagram | Publish an image with a caption |
| Goodreads | Search adapter only. Posting is manual. |
| KDP | Read a rank through an external provider or import CSV data |
| Claude | Drafting through a separate provider API |

The server binds to loopback. Posting routes default to disabled. An operator who deliberately sets `BOOKLITE_LIVE_POSTS=true` and supplies credentials must also type `PUBLISH` in the server terminal for each exact request. A decline, timeout, missing terminal or duplicate attempt blocks delivery. The server remembers identical serialized requests only until restart. After a provider error, check the channel before trying again. There is no persistent delivery ledger or multi-user authentication. Read and model requests are separate from the post gate.

## Scope

| Public Lite project | Private system |
| --- | --- |
| One book and one author voice | Multiple personas and schedules |
| Local dashboard and simulated outbox | Internal campaign operations |
| Manual artwork | Separate creative tooling |

Treat provider access and availability as independent integration checks. Report reproducible issues using fictional material and omit credentials and manuscripts. [MIT license](LICENSE).
