# A fake `ssh` for tests: the command-line surface an SSH link uses, run on this machine. No network, no sshd, no keys.
#
#   sh fake-ssh.sh <state> [ssh's options] [target] [--] [command…]
#
# <state> is a folder that stands for the far machine and says how it behaves:
#   <state>/home         its home: commands run there with HOME set to it (when it exists)
#   <state>/password     it asks for this password: in BatchMode it refuses, else it prompts "password: " for a line
#   <state>/unreachable  it cannot be reached
#   <state>/forward      what `-W host:port` reaches: this command, run with the stream as its input and output
#   <state>/log          each invocation's arguments, a line each (appended)
#
# What it emulates: a master (`-M -N -o ControlPath=X`) that stays up until killed and keeps its pid in X while it
# lives; `-O check` and `-O exit` against X; commands over X (`-S X … target -- command`: the words joined by spaces,
# run by sh, as ssh hands them to the login shell); `-tt` (the same, or a login shell without a command); `-W`.
state=$1
shift
printf '%s\n' "$*" >>"$state/log"

master=false batch=false control="" check="" forward="" target=""
while [ $# -gt 0 ]; do
  case $1 in
    -M) master=true ;;
    -N | -T | -t | -tt | -q | -v) ;;
    -S) control=$2; shift ;;
    -O) check=$2; shift ;;
    -W) forward=$2; shift ;;
    -o)
      case $2 in
        ControlPath=*) control=${2#ControlPath=} ;;
        BatchMode=yes) batch=true ;;
      esac
      shift
      ;;
    -p | -l | -i | -F | -J | -E) shift ;;
    --) shift; break ;;
    -*) ;;
    *)
      if [ -z "$target" ]; then target=$1; else break; fi
      ;;
  esac
  shift
done
[ "${1-}" = "--" ] && shift

alive() { [ -n "$control" ] && [ -f "$control" ] && kill -0 "$(cat "$control")" 2>/dev/null; }

if [ -n "$check" ]; then
  if ! alive; then
    echo "Control socket connect($control): No such file or directory" >&2
    exit 255
  fi
  case $check in
    check) echo "Master running (pid=$(cat "$control"))" >&2 ;;
    exit) kill "$(cat "$control")"; echo "Exit request sent." >&2 ;;
  esac
  exit 0
fi

if $master; then
  if [ -f "$state/unreachable" ]; then
    echo "ssh: connect to host $target port 22: Connection refused" >&2
    exit 255
  fi
  if [ -f "$state/password" ]; then
    if $batch; then
      echo "$target: Permission denied (publickey,password)." >&2
      exit 255
    fi
    tries=0
    while :; do
      printf '%s@%s password: ' "${target%%@*}" "${target#*@}"
      IFS= read -r answer || exit 255
      [ "$answer" = "$(cat "$state/password")" ] && break
      tries=$((tries + 1))
      if [ $tries -ge 3 ]; then
        echo "$target: Permission denied (publickey,password)."
        exit 255
      fi
      echo "Permission denied, please try again."
    done
  fi
  trap 'rm -f "$control"; exit 0' TERM INT HUP
  echo $$ >"$control"
  while :; do
    sleep 1 &
    wait $!
  done
fi

if ! alive; then
  echo "Control socket connect($control): No such file or directory" >&2
  exit 255
fi
if [ -d "$state/home" ]; then
  HOME=$state/home
  export HOME
  cd "$HOME" || exit 255
fi
SHELL=sh
export SHELL

if [ -n "$forward" ]; then
  [ -f "$state/forward" ] && exec sh -c "$(cat "$state/forward")"
  echo "channel 0: open failed: connect failed: Connection refused" >&2
  exit 255
fi
[ $# -eq 0 ] && exec sh -l
# sshd runs a command in a session of its own: killing the client does not end it (setsid, where there is one).
command -v setsid >/dev/null && exec setsid -w sh -c "$*"
exec sh -c "$*"
