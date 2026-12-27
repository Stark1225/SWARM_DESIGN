#!/bin/sh
cd "$(dirname "$0")" || exit 1
PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
export PATH
if ! command -v npm >/dev/null 2>&1; then
  echo '未找到 npm。请先完成电脑端的 Node.js 24 安装。'
  status=1
else
  npm run pair:windows -- "$@"
  status=$?
fi
printf '\n按回车关闭。'
read -r answer
exit "$status"
