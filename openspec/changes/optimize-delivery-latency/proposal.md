# Reduce page startup time and text relay overhead

## Why
Home visitors download all articles and the Markdown renderer. Large text requests repeat media work and slow responses are difficult to attribute.

## What Changes
- Split secondary routes, render public first paint at build time and explicitly limit shared HTML caching.
- Collapse fixed-window accounting to one Redis operation and defer media-only work until route selection.
- Measure text requests without retaining payloads. Keep current providers, protocols, billing and cancellation behavior.

## Impact
The frontend and Go Relay can ship independently. Revert the affected deployment on regressions and purge public HTML when switching versions. Evaluate provider timeouts, paid comparisons and alternate origins separately.
