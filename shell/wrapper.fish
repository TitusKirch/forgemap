# forgemap shell integration — drop into your ~/.config/fish/config.fish:
#   forgemap shell-init fish | source

function FORGEMAP_WRAPPER --description "forgemap with cd interception"
  if test (count $argv) -ge 1 -a "$argv[1]" = "cd"
    set --erase argv[1]
    set target ""
    if test (count $argv) -eq 0
      set target (command forgemap pick --worktrees); or return $status
    else
      set target (command forgemap path --cloned $argv[1]); or return $status
    end
    test -n "$target"; and builtin cd $target
    return
  end
  if contains -- "$argv[1]" wt worktree
    for arg in $argv
      if contains -- "$arg" -h --help add remove
        command forgemap $argv
        return $status
      end
    end
    set -l target (command forgemap $argv); or return $status
    test -n "$target"; and builtin cd $target
    return
  end
  command forgemap $argv
end
