#!/bin/sh
# Open a new blank TextEdit sample only after the Mac operator chooses a policy and consents.
exec /bin/sh "$(dirname "$0")/Pair-Windows.command" --mode textedit
