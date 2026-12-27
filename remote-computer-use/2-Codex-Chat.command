#!/bin/sh
# Direct Mac entry point for the same bounded chat service.
exec /bin/sh "$(dirname "$0")/Pair-Windows.command" --mode chat
