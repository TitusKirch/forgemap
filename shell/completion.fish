# forgemap fish completion — drop into your ~/.config/fish/config.fish:
#   forgemap completion fish | source

# Subcommands (depth 1).
complete -c forgemap -f -n '__fish_use_subcommand' -a 'clone import cleanup delete move cd path open list pick status sync validate info self-update completion shell-init config forge'

# Flags per subcommand (with fixed value sets where applicable).
complete -c forgemap -n '__fish_seen_subcommand_from clone' -l ssh
complete -c forgemap -n '__fish_seen_subcommand_from clone' -l https
complete -c forgemap -n '__fish_seen_subcommand_from clone' -l config
complete -c forgemap -n '__fish_seen_subcommand_from import' -l type -x -a 'forgemap'
complete -c forgemap -n '__fish_seen_subcommand_from import' -l format -x -a 'pretty json'
complete -c forgemap -n '__fish_seen_subcommand_from import' -l remote-check
complete -c forgemap -n '__fish_seen_subcommand_from import' -l fix
complete -c forgemap -n '__fish_seen_subcommand_from import' -l write-config
complete -c forgemap -n '__fish_seen_subcommand_from import' -l out
complete -c forgemap -n '__fish_seen_subcommand_from import' -l force
complete -c forgemap -n '__fish_seen_subcommand_from cleanup' -l days
complete -c forgemap -n '__fish_seen_subcommand_from cleanup' -l forge
complete -c forgemap -n '__fish_seen_subcommand_from cleanup' -l dry-run
complete -c forgemap -n '__fish_seen_subcommand_from cleanup' -l yes
complete -c forgemap -n '__fish_seen_subcommand_from cleanup' -l include-worktrees
complete -c forgemap -n '__fish_seen_subcommand_from cleanup' -l include-dirty
complete -c forgemap -n '__fish_seen_subcommand_from cleanup' -l include-unpushed
complete -c forgemap -n '__fish_seen_subcommand_from cleanup' -l include-stashed
complete -c forgemap -n '__fish_seen_subcommand_from cleanup' -l cache
complete -c forgemap -n '__fish_seen_subcommand_from cleanup' -l no-cache
complete -c forgemap -n '__fish_seen_subcommand_from cleanup' -l config
complete -c forgemap -n '__fish_seen_subcommand_from delete' -l dry-run
complete -c forgemap -n '__fish_seen_subcommand_from delete' -l yes
complete -c forgemap -n '__fish_seen_subcommand_from delete' -l include-worktrees
complete -c forgemap -n '__fish_seen_subcommand_from delete' -l include-dirty
complete -c forgemap -n '__fish_seen_subcommand_from delete' -l include-unpushed
complete -c forgemap -n '__fish_seen_subcommand_from delete' -l include-stashed
complete -c forgemap -n '__fish_seen_subcommand_from delete' -l config
complete -c forgemap -n '__fish_seen_subcommand_from move' -l all
complete -c forgemap -n '__fish_seen_subcommand_from move' -l remote-check
complete -c forgemap -n '__fish_seen_subcommand_from move' -l no-remote-check
complete -c forgemap -n '__fish_seen_subcommand_from move' -l agents
complete -c forgemap -n '__fish_seen_subcommand_from move' -l dry-run
complete -c forgemap -n '__fish_seen_subcommand_from move' -l yes
complete -c forgemap -n '__fish_seen_subcommand_from move' -l config
complete -c forgemap -n '__fish_seen_subcommand_from path' -l cloned
complete -c forgemap -n '__fish_seen_subcommand_from path' -l config
complete -c forgemap -n '__fish_seen_subcommand_from open' -l config
complete -c forgemap -n '__fish_seen_subcommand_from list ls' -l format -x -a 'auto pretty path slug'
complete -c forgemap -n '__fish_seen_subcommand_from list ls' -l filter
complete -c forgemap -n '__fish_seen_subcommand_from list ls' -l limit
complete -c forgemap -n '__fish_seen_subcommand_from list ls' -l config
complete -c forgemap -n '__fish_seen_subcommand_from pick' -l config
complete -c forgemap -n '__fish_seen_subcommand_from status' -l format -x -a 'pretty json'
complete -c forgemap -n '__fish_seen_subcommand_from status' -l forge
complete -c forgemap -n '__fish_seen_subcommand_from status' -l filter
complete -c forgemap -n '__fish_seen_subcommand_from status' -l query
complete -c forgemap -n '__fish_seen_subcommand_from status' -l cache
complete -c forgemap -n '__fish_seen_subcommand_from status' -l no-cache
complete -c forgemap -n '__fish_seen_subcommand_from status' -l config
complete -c forgemap -n '__fish_seen_subcommand_from sync' -l pull
complete -c forgemap -n '__fish_seen_subcommand_from sync' -l concurrency
complete -c forgemap -n '__fish_seen_subcommand_from sync' -l sequential
complete -c forgemap -n '__fish_seen_subcommand_from sync' -l forge
complete -c forgemap -n '__fish_seen_subcommand_from sync' -l filter
complete -c forgemap -n '__fish_seen_subcommand_from sync' -l query
complete -c forgemap -n '__fish_seen_subcommand_from sync' -l cache
complete -c forgemap -n '__fish_seen_subcommand_from sync' -l no-cache
complete -c forgemap -n '__fish_seen_subcommand_from sync' -l config
complete -c forgemap -n '__fish_seen_subcommand_from validate' -l json
complete -c forgemap -n '__fish_seen_subcommand_from validate' -l config
complete -c forgemap -n '__fish_seen_subcommand_from info' -l json
complete -c forgemap -n '__fish_seen_subcommand_from info' -l config
complete -c forgemap -n '__fish_seen_subcommand_from self-update' -l check
complete -c forgemap -n '__fish_seen_subcommand_from self-update' -l print
complete -c forgemap -n '__fish_seen_subcommand_from self-update' -l json
complete -c forgemap -n '__fish_seen_subcommand_from self-update' -l yes
complete -c forgemap -n '__fish_seen_subcommand_from completion' -l install
complete -c forgemap -n '__fish_seen_subcommand_from shell-init' -l name
complete -c forgemap -n '__fish_seen_subcommand_from shell-init' -l install

# Shell flavor for completion / shell-init (depth 2).
function __forgemap_needs_shell
  set -l tokens (commandline -opc)
  set -l shell_cmds "completion" "shell-init"
  if test (count $tokens) -ge 2; and contains $tokens[2] $shell_cmds
    return 0
  end
  return 1
end
complete -c forgemap -f -n '__forgemap_needs_shell' -a 'zsh bash fish'

# Slugs (depth 2) for commands that take one.
function __forgemap_needs_slug
  set -l tokens (commandline -opc)
  set -l slug_cmds "clone" "delete" "move" "cd" "path" "open" "list" "ls" "pick"
  if test (count $tokens) -ge 2; and contains $tokens[2] $slug_cmds
    return 0
  end
  return 1
end

complete -c forgemap -f -n '__forgemap_needs_slug' \
  -a '(forgemap list --format slug 2>/dev/null)'
