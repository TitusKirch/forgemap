# forgemap shell integration — drop into your ~/.zshrc / ~/.bashrc:
#   eval "$(forgemap shell-init)"
#
# Wraps the forgemap binary so that `FORGEMAP_WRAPPER cd <slug>` actually changes
# directory in this shell. All other subcommands fall through unchanged.

FORGEMAP_WRAPPER() {
  if [ "$1" = "cd" ]; then
    shift
    local target
    if [ "$#" -eq 0 ]; then
      target=$(command forgemap pick) || return $?
    else
      target=$(command forgemap path --cloned "$1") || return $?
    fi
    [ -n "$target" ] && builtin cd "$target"
    return
  fi
  command forgemap "$@"
}
