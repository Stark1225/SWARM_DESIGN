#!/bin/sh
# Export only committed source files. Keep the handoff small and independent of host builds.
set -eu
cd "$(dirname "$0")/../.."
component=remote-computer-use
commit=$(git rev-parse --verify HEAD)
if ! git diff --quiet "$commit" -- README.md AGENTS.md CHANGELOG.md "$component"; then
  echo 'Commit the release changes first. Archives are built from HEAD.' >&2
  exit 1
fi
version=$(node -p 'require("./remote-computer-use/package.json").version')
label="v$version"
out="$component/dist"
mkdir -p "$out"
source_name="SWARM_DESIGN-remote-computer-use-$label.zip"
client_name="SWARM_DESIGN-CLI-handoff-$label.zip"
client_readme="# SWARM_DESIGN · CLI 对接包 $label

请从[跨机接入与验收](CONNECT.md)开始。CLI 电脑只需 Node.js 24 或以上版本和 OpenSSH，示例使用 POSIX shell。先检查 SSH 主机身份，再核对电脑端环境、目标和输入策略。

[接口约定](CONTRACT.md) · [OpenAPI](openapi.json) · [Codex 配置片段](examples/codex.toml)

来源为 [SWARM_DESIGN](https://github.com/Stark1225/SWARM_DESIGN/tree/$commit/remote-computer-use)。包内不含任何访问凭据，配置后的 .local 目录只留在本机。"
# An explicit allowlist keeps private configuration and build products out of the client kit.
git archive --format=zip --prefix=swarm-rcu-client/ -o "$out/$client_name" \
  --mtime="@$(git show -s --format=%ct "$commit")" \
  --add-virtual-file="swarm-rcu-client/README.md:$client_readme" \
  "$commit:$component" .gitignore CONNECT.md CONTRACT.md openapi.json \
  examples/ssh_config.example examples/client.env.example examples/tunnel.sh \
  examples/preflight.mjs examples/smoke.mjs examples/two-turn.mjs examples/codex.toml
git archive --format=zip --prefix=SWARM_DESIGN/ -o "$out/$source_name" \
  "$commit" README.md AGENTS.md CHANGELOG.md "$component"
cd "$out"
shasum -a 256 "$client_name" "$source_name" > "SWARM_DESIGN-$label.sha256"
cat "SWARM_DESIGN-$label.sha256"
