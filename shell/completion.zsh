# forgemap zsh completion — drop into your ~/.zshrc:
#   eval "$(forgemap completion zsh)"
_forgemap() {
  local -a subcommands
  subcommands=('clone' 'import' 'cleanup' 'delete' 'move' 'cd' 'path' 'open' 'list' 'pick' 'status' 'sync' 'validate' 'info' 'self-update' 'completion' 'shell-init' 'config' 'forge')
  local cmd="${words[2]}"
  local prev="${words[CURRENT-1]}"
  local cur="${words[CURRENT]}"

  if (( CURRENT == 2 )); then
    _describe 'forgemap subcommand' subcommands
    return
  fi

  # Values for flags with a fixed set (e.g. --format), keyed by "<cmd>:<flag>".
  case "$cmd:$prev" in
    import:--format) compadd pretty json; return ;;
    import:--type) compadd forgemap; return ;;
    list:--format) compadd auto pretty path slug; return ;;
    ls:--format) compadd auto pretty path slug; return ;;
    status:--format) compadd pretty json; return ;;
  esac

  # Flag names for the current subcommand.
  if [[ "$cur" == -* ]]; then
    case "$cmd" in
    clone) compadd -- --ssh --https --config; return ;;
    import) compadd -- --type --format --remote-check --fix --write-config --out --force; return ;;
    cleanup) compadd -- --days --forge --dry-run --yes --include-worktrees --include-dirty --include-unpushed --include-stashed --cache --no-cache --config; return ;;
    delete) compadd -- --dry-run --yes --include-worktrees --include-dirty --include-unpushed --include-stashed --config; return ;;
    move) compadd -- --all --remote-check --no-remote-check --agents --dry-run --yes --config; return ;;
    path) compadd -- --cloned --config; return ;;
    open) compadd -- --config; return ;;
    list) compadd -- --format --filter --limit --config; return ;;
    ls) compadd -- --format --filter --limit --config; return ;;
    pick) compadd -- --config; return ;;
    status) compadd -- --format --forge --filter --query --cache --no-cache --config; return ;;
    sync) compadd -- --pull --concurrency --sequential --forge --filter --query --cache --no-cache --config; return ;;
    validate) compadd -- --json --config; return ;;
    info) compadd -- --json --config; return ;;
    self-update) compadd -- --check --print --json --yes; return ;;
    completion) compadd -- --install; return ;;
    shell-init) compadd -- --name --install; return ;;
    esac
    return
  fi

  # Positional values (repo slugs, or a shell name).
  case "$cmd" in
    clone|delete|move|cd|path|open|list|ls|pick)
      local -a slugs
      slugs=("${(@f)$(forgemap list --format slug 2>/dev/null)}")
      _describe 'slug' slugs
      ;;
    completion) compadd zsh bash fish ;;
    shell-init) compadd zsh bash fish ;;
  esac
}
compdef _forgemap forgemap
