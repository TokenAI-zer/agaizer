#!/bin/bash
exec 2>/dev/null

case ${1:-} in
  claude|codex) agent=$1 ;;
  *) exit 0 ;;
esac

data_home=${AGAIZER_HOME:-$HOME/.agaizer}
socket=$data_home/hook.sock
query="agent=$agent"
if [[ -n ${TMUX_PANE:-} ]]; then
  encoded_pane=${TMUX_PANE//%/%25}
  query+="&pane=$encoded_pane"
fi

tmp=
curl_pid=
cleanup() {
  if [[ -n ${curl_pid:-} ]]; then
    kill "$curl_pid" 2>/dev/null
    wait "$curl_pid" 2>/dev/null
  fi
  if [[ -n ${tmp:-} ]]; then
    rm -f "$tmp"
  fi
}
trap cleanup EXIT
trap 'exit 0' TERM INT

tmp=$(mktemp "$data_home/.hook.XXXXXX") || exit 0
exec 3<&0
curl --silent --unix-socket "$socket" --max-time 610 \
  --request POST --header 'Content-Type: application/json' \
  --data-binary @- --write-out $'\n%{http_code}' \
  "http://localhost/hook?$query" <&3 >"$tmp" &
curl_pid=$!
exec 3<&-
wait "$curl_pid"
curl_status=$?
curl_pid=
if [[ $curl_status -ne 0 ]]; then
  exit 0
fi
result=$(<"$tmp")
status=${result##*$'\n'}
body=${result%$'\n'*}
if [[ $status == 2* ]]; then
  printf '%s' "$body"
fi
exit 0
