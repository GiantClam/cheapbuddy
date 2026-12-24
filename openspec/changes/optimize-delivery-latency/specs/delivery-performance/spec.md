## ADDED Requirements

### Requirement: Public first paint
The site SHALL serve useful public homepage content before JavaScript runs and reduce initial compressed JavaScript by at least 30% relative to the same local build. Private state SHALL only load at runtime.

#### Scenario: Anonymous home visit
- **WHEN** a user opens the homepage
- **THEN** the initial JavaScript graph excludes Markdown rendering, posts and dedicated documentation views
- **AND** direct navigation to those views remains functional

### Requirement: Explicit cache eligibility
The server SHALL restrict shared HTML caching to anonymous, query-free GET and HEAD requests on known public routes and retain browser revalidation.

#### Scenario: Private or unknown path
- **WHEN** a visitor sends credentials or requests a payment, unknown article or account route
- **THEN** the server does not opt that response into shared edge caching

### Requirement: Preserve relay semantics
The Relay SHALL limit fixed windows atomically, skip media hashing for pure text, and preserve aliases, size limits, media deduplication, cancellation and incremental response delivery.

#### Scenario: Text with no alias match
- **WHEN** an admitted request is forwarded
- **THEN** the upstream receives the original bytes and the same limit policy applies

### Requirement: Bounded performance telemetry
Text timing metrics SHALL distinguish local work from upstream transport and exclude prompts, outputs, secrets and raw headers.

#### Scenario: Long SSE response
- **WHEN** the response streams
- **THEN** instrumentation preserves flushing and does not label response headers as visible text
