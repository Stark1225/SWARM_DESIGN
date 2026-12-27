#!/bin/sh
# Pin one real Mac window. The operator chooses read-only or per-action confirmation.
exec /bin/sh "$(dirname "$0")/Pair-Windows.command" --mode window
