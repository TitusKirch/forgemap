# forgemap bash completion — drop into your ~/.bashrc:
#   eval "$(forgemap completion bash)"
_forgemap_completion() {
  local cur prev cmd flags
  COMPREPLY=()
  cur="${COMP_WORDS[COMP_CWORD]}"
  prev="${COMP_WORDS[COMP_CWORD-1]}"
  cmd="${COMP_WORDS[1]}"

  if [ "$COMP_CWORD" = "1" ]; then
    COMPREPLY=( $(compgen -W "clone import cleanup delete move cd path open list pick status sync validate info self-update completion shell-init config forge" -- "$cur") )
    return
  fi

  # Values for flags with a fixed set (e.g. --format), keyed by "<cmd>:<flag>".
  case "$cmd:$prev" in
    import:--format) COMPREPLY=( $(compgen -W "pretty json" -- "$cur") ); return ;;
    import:--type) COMPREPLY=( $(compgen -W "forgemap" -- "$cur") ); return ;;
    list:--format) COMPREPLY=( $(compgen -W "auto pretty path slug" -- "$cur") ); return ;;
    ls:--format) COMPREPLY=( $(compgen -W "auto pretty path slug" -- "$cur") ); return ;;
    status:--format) COMPREPLY=( $(compgen -W "pretty json" -- "$cur") ); return ;;
  esac

  # Flag names for the current subcommand.
  if [[ "$cur" == -* ]]; then
    case "$cmd" in
    clone) flags="--ssh --https --config" ;;
    import) flags="--type --format --remote-check --fix --write-config --out --force" ;;
    cleanup) flags="--days --forge --dry-run --yes --include-worktrees --include-dirty --include-unpushed --include-stashed --cache --no-cache --config" ;;
    delete) flags="--dry-run --yes --include-worktrees --include-dirty --include-unpushed --include-stashed --config" ;;
    move) flags="--all --remote-check --no-remote-check --agents --dry-run --yes --config" ;;
    path) flags="--cloned --config" ;;
    open) flags="--config" ;;
    list) flags="--format --filter --limit --config" ;;
    ls) flags="--format --filter --limit --config" ;;
    pick) flags="--config" ;;
    status) flags="--format --forge --filter --query --cache --no-cache --config" ;;
    sync) flags="--pull --concurrency --sequential --forge --filter --query --cache --no-cache --config" ;;
    validate) flags="--json --config" ;;
    info) flags="--json --config" ;;
    self-update) flags="--check --print --json --yes" ;;
    completion) flags="--install" ;;
    shell-init) flags="--name --install" ;;
    esac
    COMPREPLY=( $(compgen -W "$flags" -- "$cur") )
    return
  fi

  # Positional values (repo slugs, or a shell name).
  case "$cmd" in
    clone|delete|move|cd|path|open|list|ls|pick)
      local slugs
      slugs=$(forgemap list --format slug 2>/dev/null)
      COMPREPLY=( $(compgen -W "$slugs" -- "$cur") )
      ;;
    completion) COMPREPLY=( $(compgen -W "zsh bash fish" -- "$cur") ) ;;
    shell-init) COMPREPLY=( $(compgen -W "zsh bash fish" -- "$cur") ) ;;
  esac
}
complete -F _forgemap_completion forgemap
