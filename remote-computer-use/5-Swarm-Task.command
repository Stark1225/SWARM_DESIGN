#!/bin/sh
# One authorized document task. Never fall back to generic window sharing.
exec /bin/sh "$(dirname "$0")/Pair-Windows.command" --mode task
