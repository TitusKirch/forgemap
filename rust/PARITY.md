# Rust parity with forgemap v0.14.0

The comparison builds the released TypeScript tag `v0.14.0` (commit `0fa32eeb2035eacfc3369942f19218127eac7bad`) and a native release binary. The standalone Rust source snapshot uses the crate version, so both identify as 0.14.0. In a Git checkout, the build script stamps development builds with the commit count and abbreviated SHA.

## Reproduce the synthetic run

With Git, Python 3, Node 24, pnpm 12 and the crate toolchain available, run these commands from the checkout on Linux. Use a fresh build directory.

```sh
set -eu
build=$(mktemp -d)
sh scripts/parity/build.sh "$PWD" "$build"
python3 scripts/parity/compare.py --ts "$build/ts/dist/bin/forgemap.mjs" --rust "$build/target/release/forgemap"
```

The CI job **Rust and v0.14.0 fixture parity** runs this comparison and records the output in the job summary. The fixture creates its own Git history, home, forge command stubs, old scan cache, Claude project, Codex transcripts and SQLite database. It includes 201 checkouts across GitHub, GitLab subgroups and a plain Git host. It also contains case-only clashes, a plain directory, nested markers, linked and external checkouts, and dirty, locked, unpushed, stashed and prunable states. One locked external checkout is removed to simulate an unmounted drive. Both CLIs refuse its deletion with the unlock instruction and keep its repository during cleanup while reporting other eligible repositories. The applied move checks the synthetic filesystem and agent records after both dry runs.

## Measured output

In a Linux fixture run, all 1,348 generated path forms agreed on output and exit status. Both CLIs resolved 1,342 to the expected path. Six ordinary forms for a nested linked GitHub worktree exited 1 with empty stdout and the expected forge-depth diagnostic from each CLI. Its bare cloned lookup succeeded. The comparator checks the configured default forge and verifies the checkout with Git before allowing that rejection. These cover qualified slugs, bare and cloned lookups, HTTP(S), SSH and SCP forms, and GitLab web links. The four existing list formats (auto, pretty, path and slug), status JSON, validate JSON and offline import JSON matched byte for byte. The release has no JSON list format. Each run prints the SHA-256 pair and wall time for every comparison.

For info JSON the harness verifies each executable path independently, checks the release's Node version, package root and build reason, then compares the remaining fields in order. Dry runs compare move plans and agent plans, cleanup candidates and keep reasons, and deletion decisions for each worktree safeguard. Diagnostics use stderr in the native CLI. The comparison accounts for the released CLI's stdout notices.

Two of seven fuzzy queries changed their first result. Each cell lists the top five hits available, in order.

| Query            | v0.14.0 top five                                                                                         | Rust top five                                                                                                                                        | Top-1 changed |
| ---------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| project-080      | group/sub0/tools/project-080, tools/project-020, tools/project-030, tools/project-040, tools/project-050 | group/sub0/tools/project-080                                                                                                                         | no            |
| proj08           | ∅                                                                                                        | group/sub0/tools/project-080, group/sub0/tools/project-084, group/sub0/tools/project-088, group/sub1/tools/project-081, group/sub1/tools/project-085 | yes           |
| tools            | tools/Case, tools/case, tools/detached, tools/dirty, tools/gone                                          | tools/Case, tools/case, tools/detached, tools/dirty, tools/gone                                                                                      | no            |
| cse              | ∅                                                                                                        | tools/Case, tools/case                                                                                                                               | yes           |
| old-name         | tools/old-name                                                                                           | tools/old-name                                                                                                                                       | no            |
| tools/Case       | tools/Case, tools/case, tools/A.branches/topic, tools/detached, tools/gone                               | tools/Case, tools/case                                                                                                                               | no            |
| nosuchrepository | ∅                                                                                                        | ∅                                                                                                                                                    | no            |

The native matcher uses nucleo-matcher. Exact or strict matches take precedence. Both newly matched queries were empty in the release. The maintainer's redacted comparison at `f668eba` recorded one of seven fixed queries changing from no hit to a native hit. The aggregate report withheld the hit identity. Each new comparison runs the same queries and records the observed winners, including empty results.

For unfiltered discovery the reference walks forges in configuration order and sorts each directory's child names by UTF-16 code units, including case and punctuation. It starts up to 32 siblings per directory. A namespace waits for a directory stat before opening its children, so shallow repositories in another branch can appear before deeper siblings. The release uses locale collation for its cache fingerprint. List output and status rows retain the scan order. CI pins the release to one libuv filesystem worker because concurrent filesystem completions can otherwise reorder the output.

| Operation                 | v0.14.0 ms | Rust ms |
| ------------------------- | ---------: | ------: |
| list, five-process median |       82.3 |     1.7 |
| path, five-process median |       75.2 |     1.1 |
| status JSON               |     1166.1 |   147.3 |
| validate JSON             |      142.0 |    69.7 |
| import offline JSON       |      763.7 |   103.3 |
| move dry run              |      275.7 |   867.9 |
| move dry run with agents  |      276.5 |   938.5 |
| cleanup dry run           |     1463.6 |   818.9 |

These are wall times from the same fixture run. Move dry runs were slower in Rust. CI measures every operation again on its runner.

## CLI and configuration differences

- Clap supports `forgemap help [command]` and `--help`. The release treats `help` as an unknown command. Runtime failures exit 1, argument errors exit 2, and successful commands exit 0.
- `ls` is the `list` alias. Use documented kebab-case flags, such as `--dry-run` and `--no-remote-check`. The shell wrapper implements `cd`. Prompts use dialoguer.
- The native CLI loads JSON and YAML. Before upgrading a TS/JS config, run `npx --yes --package=forgemap@0.14.0 -- forgemap config migrate`. Migration executes the user's config in the released runtime.
- The YAML round-trip test changes a forge host while preserving the leading comment, the inline comment and an unrelated quoted scalar byte for byte. The selected combination uses serde-saphyr for deserialization and yaml-edit's file syntax tree for edits. Serializing the deserialized config alone loses the comments.
- The native scan cache has its own filename and version. A TypeScript cache may coexist. The fixture seeds the old cache before running either binary.
- A clean, pushed external worktree is described as an external worktree. A blocker appears once, and a prunable registration names `git worktree prune`. Deletion still requires the remote and local checks.
- Native updater fixtures run with `python3 scripts/parity/update.py` and require minisign. Pass `--s0 /path/to/forgemap-0.14.0.tgz --s0-deps /path/to/built-S0/node_modules` to exercise the published TypeScript CLI updating through npm. The fixture checks the tarball against the published SHA-512, builds a native host binary with a disposable key and serves the signed packages on loopback.

## Maintainer evidence for #152

From the directory where the release normally discovers your config, run `sh /absolute/path/to/checkout/scripts/parity-real.sh` and redirect stdout to a report **outside the repository tree being compared**. The report identifies the source checkout and its clean or modified state. Collect it at the pushed head for #149 and the #152 sign-off. Real-mode output shows path outcome counts, comparison hashes, fixed-query hit counts and top-result changes. It omits repository names and path arguments, including on failure. The script requires Linux with bubblewrap and working user namespaces, the build tools above, sufficient scratch memory and access to locked dependencies. It obtains the configured root from `info` and runs listing, path resolution, status, validation, offline import, fuzzy queries, timing, and move, cleanup and deletion dry runs.

For an offline run, supply the historical frozen pnpm store through `FORGEMAP_PARITY_PNPM_STORE`, its populated metadata directory through `PNPM_CONFIG_CACHE_DIR`, and the locked Cargo registry through `CARGO_HOME`. Set `PNPM_CONFIG_OFFLINE=true` and `CARGO_NET_OFFLINE=true`. The filesystem is mounted read-only and temporary build products, caches and empty agent homes live in a private tmpfs. The script itself is exercised against synthetic repositories. The maintainer supplies the separate real-tree measurement.
