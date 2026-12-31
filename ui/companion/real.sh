# The real path of $1, whose end need not exist, as GNU's `realpath -m`, which macOS lacks.
real() {
  local path=$1 rest= link tries=40
  [[ $path == /* ]] || path=$PWD/$path
  while [[ $path == //* ]]; do path=${path#/}; done
  while [ -n "$path" ]; do
    if [ -L "$path" ] && [ $tries -gt 0 ]; then
      tries=$((tries - 1)); link=$(readlink "$path")
      if [[ $link == /* ]]; then path=$link; else path=${path%/*}/$link; fi
    elif [ -d "$path" ]; then path=$(cd "$path" && pwd -P); [ "$path" != / ] || path=; break
    else
      case ${path##*/} in '' | .) ;; ..) path=${path%/*} ;; *) rest=/${path##*/}$rest ;; esac
      path=${path%/*}
    fi
  done
  path=$path$rest; printf '%s\n' "${path:-/}"
}
