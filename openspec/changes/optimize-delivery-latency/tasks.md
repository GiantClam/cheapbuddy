## 1. Local delivery
- [x] 1.1 Verify connection tests and establish frontend and Relay baselines.
- [x] 1.2 Split secondary pages and verify public first paint and route navigation.
- [x] 1.3 Limit edge caching to eligible public pages and test bypasses.
- [x] 1.4 Preserve fixed-window limits with one atomic Redis operation.
- [x] 1.5 Remove redundant text body work and benchmark large requests.
- [x] 1.6 Add safe request timings and test cancellation and streaming.
- [x] 1.7 Run frontend, Relay and OpenSpec verification.

## 2. Rollout and measurement
- [x] 2.1a Release frontend, invalidate changed public HTML and verify cache headers and LCP.
- [x] 2.1b Release Relay separately and verify readiness, authentication and CORS.
- [ ] 2.1c Validate first visible text in a real production stream, independently of response headers.
- [ ] 2.1d Inspect sampled text timings once organic text requests are available.
- [ ] 2.2 Correlate Sub2API and supplier timings, measure connection reuse and review long-context outliers by model.
- [ ] 2.3 Validate alternate origin and retry billing before a controlled trial. Keep current defaults until evidence supports changing them.

## Release checks
The edge rule covers the apex and www over HTTPS. Use exact public paths for the homepage, blog, API docs,
ComfyUI, Hypit and published posts. Include both slash variants for each non-root path. Keep method,
empty-query, credential and truncated-header checks. Add new posts to the rule when publishing them.
Purge the changed HTML URLs on both hosts after deployment or rollback, especially when asset hashes change.
Check the new HTML and scripts, then verify a second anonymous hit and a cookie bypass.

Upload the committed Relay tree separately with its Dockerfile and config, excluding service credentials and
unrelated repositories. Confirm readiness, the model mapping checksum and the CORS preflight.
Compare reconciliation warnings by distinct request before attributing them to a release.
