#!/bin/sh
# Foreground OpenSSH forwarding only. This terminal does not need an RCU credential.
set -eu
unset RCU_TOKEN
usage() {
  echo 'Usage: sh examples/tunnel.sh <verified-ssh-alias>' >&2
  exit 2
}
[ "$#" -eq 1 ] || usage
case "$1" in ''|[!A-Za-z0-9]*|*[!A-Za-z0-9._-]*) usage ;; esac
local_port=${RCU_PORT-7821}
remote_port=${RCU_REMOTE_PORT-7821}
for port in "$local_port" "$remote_port"; do
  case "$port" in ''|0*|*[!0-9]*|??????*) usage ;; esac
  [ "$port" -le 65535 ] || usage
done
config=${RCU_SSH_CONFIG-.local/ssh_config}
if [ ! -f "$config" ]; then
  echo 'Missing dedicated SSH configuration. See CONNECT.md.' >&2
  exit 2
fi
# Only accept an alias explicitly listed in this dedicated file. Avoid falling back to a DNS name.
if ! awk -v alias="$1" '
  { sub(/#.*/, ""); gsub(/=/, " "); key = tolower($1) }
  key == "host" { for (i = 2; i <= NF; i++) if (("@" $i) == ("@" alias)) listed = 1 }
  key ~ /^(include|match|localforward|remoteforward|dynamicforward|clearallforwardings)$/ { extra = 1 }
  END { exit !(listed && !extra) }
' < "$config"; then
  echo 'Use a literal Host alias and a dedicated file without other forwards, Match or Include.' >&2
  exit 2
fi
# The fixed local message indicates that OpenSSH bound the port. Check /v1/identify separately.
exec ssh -F "$config" -N -T -n -a -x -S none \
  -o ControlMaster=no -o GatewayPorts=no -o Tunnel=no \
  -o BatchMode=yes -o StrictHostKeyChecking=yes -o UpdateHostKeys=no \
  -o ConnectTimeout=8 -o ConnectionAttempts=1 -o ExitOnForwardFailure=yes \
  -o ServerAliveInterval=10 -o ServerAliveCountMax=2 -o ForkAfterAuthentication=no \
  -o PermitLocalCommand=yes -o 'LocalCommand=echo RCU_SSH_READY' \
  -L "127.0.0.1:$local_port:127.0.0.1:$remote_port" "$1"
