## 1. Local delivery
- [x] 1.1 Verify connection tests and establish frontend and Relay baselines.
- [x] 1.2 Split secondary pages and verify public first paint and route navigation.
- [x] 1.3 Limit edge caching to eligible public pages and test bypasses.
- [x] 1.4 Preserve fixed-window limits with one atomic Redis operation.
- [x] 1.5 Remove redundant text body work and benchmark large requests.
- [x] 1.6 Add safe request timings and test cancellation and streaming.
- [x] 1.7 Run frontend, Relay and OpenSpec verification.

## 2. Rollout and measurement
- [ ] 2.1a Release frontend, invalidate changed public HTML and verify cache headers and LCP.
- [ ] 2.1b Release Relay separately and verify readiness, authentication, CORS and timing logs.
- [ ] 2.1c Validate first visible text in a real production stream, independently of response headers.
- [ ] 2.2 Correlate Sub2API and supplier timings, measure connection reuse and review long-context outliers by model.
- [ ] 2.3 Validate alternate origin and retry billing before a controlled trial. Keep current defaults until evidence supports changing them.
