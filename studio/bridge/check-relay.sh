#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
root="$PWD"
mkdir -p test-results/bridge
# The Go test overlay adds a test file, leaving the existing Relay untouched.
node --input-type=module -e '
import {writeFileSync} from "node:fs"
const overlay = {Replace:{[process.cwd()+"/relay/internal/app/studio_bridge_test.go"]:process.cwd()+"/studio/bridge/reservation_test.go"}}
writeFileSync("test-results/bridge/overlay.json",JSON.stringify(overlay))'
cd relay
export GOTOOLCHAIN=local GOPROXY=off GOSUMDB=off
go test -overlay="$root/test-results/bridge/overlay.json" ./internal/app -run '^Test(BridgeH3|H3ReservationLifecycle|H3ReserveIntent|H3ReleaseAcknowledgement|H3UncertainTerminal|H3CaptureDecision|ReleasedH3|FixedImage|H3Pricing|MediaReservation|MembershipMedia|H3ReservationMatches|AuthorizeMediaModel|MediaPermissions)' -v -count=1 |
  tee "$root/test-results/bridge/relay-tests.log"
