# Signed Rust distribution

## Installation

The last TypeScript release is v0.14.0. Before upgrading a TypeScript or JavaScript config, run `npx --yes --package=forgemap@0.14.0 -- forgemap config migrate`. The first Rust minor reads YAML or JSON. It removes the `forgemap/config` module and its `defineForgeMapConfig` export.

After the first native release, choose one of these channels.

- `npm install -g forgemap` installs the JS launcher and the exact-version optional binary for your OS and CPU. Keep optional dependencies enabled. Linux and macOS support x64 and arm64. Linux binaries link statically against musl. No npm install script runs.
- `cargo binstall --only-signed --strategies crate-meta-data forgemap` uses the crate's release URL and embedded minisign public key. Add `--version '=X.Y.Z'` to select an exact version.
- `cargo install --locked forgemap` builds from the crate and its lockfile.
- For a standalone install, get the Git commit of the desired release from a trusted source, and install minisign and curl. Set `commit` to that full commit SHA and `version` to its numeric release version, then run the block below. Fetching the complete installer from the reviewed commit pins its embedded public key independently of mutable release assets. The installer verifies the signed checksums and archive before changing the destination. It defaults to `$HOME/.local/bin` and accepts `--dir /absolute/path`.

```sh
(
  set -eu
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  curl -q --proto '=https' --proto-redir '=https' -fsSL \
    "https://raw.githubusercontent.com/TitusKirch/forgemap/${commit:?}/install.sh" \
    -o "$tmp/install.sh"
  sh "$tmp/install.sh" --version "${version:?}"
)
```

GitHub Releases carries the four archives, the configuration schema, installer, five npm tarballs, source crate, `SHA256SUMS`, and detached minisign signatures. Trusted comments bind each signature to its tag, filename and SHA-256. Before making a release public, the workflow also verifies each archive's GitHub build attestation against its name and digest, the tagged commit, `TitusKirch/forgemap/.github/workflows/release.yml`, and a GitHub-hosted runner.

## Maintainer prerequisites and outstanding evidence

1. Generate a dedicated unattended minisign keypair for **forgemap**. Store the complete private key file in its own Bitwarden Secrets Manager entry accessible to the signing job. Configure the repository variable `FORGEMAP_MINISIGN_BWS_ID` with that entry's ID. Use the existing EU Bitwarden integration and restrict access to the release workflow. The public key belongs in `minisign.pub`, `install.sh` and Cargo's binstall metadata. Record its independently verified fingerprint. The placeholder and mismatched copies fail preflight.
2. Arrange protected `npm` and `crates-io` environments with infrastructure. Configure the npm trusted publisher for **each** of `forgemap`, `@kirchdev/forgemap-linux-x64`, `@kirchdev/forgemap-linux-arm64`, `@kirchdev/forgemap-darwin-x64`, and `@kirchdev/forgemap-darwin-arm64`. Bind each to GitHub owner `TitusKirch`, repository `forgemap`, workflow `release.yml`, and environment `npm`. Bind the crate `forgemap` to the same owner, repository and workflow and the `crates-io` environment. Confirm name ownership and arrange the registries' first-package bootstrap where required. Keep long-lived registry tokens out of CI.
3. Before promotion, carry out the maintainer-owned S2 rehearsal using a prerelease or isolated rehearsal destinations. Collect the source SHA, tag, public key fingerprint, four target builds and version outputs, signed manifest, attestation verification, schema digest, crate checksum, npm integrity and provenance for all five packages. Exercise the standalone installer, signed binstall, Cargo source install and npm install on supported platforms, plus an interrupted publication and retry. Attach evidence under #146/#150. Set `FORGEMAP_S2_REHEARSAL` to the evidence URL only after sign-off. The URL is the maintainer's approval marker. Hosted runners, registry authorization, production signing and that rehearsal require external evidence.
4. Keep the port on `feat/rust` until the S3 upgrade path and the S4 sign-off are complete. The separate real-tree parity report belongs to the maintainer. Preserve the breaking-change commit when promoting. Release-please uses the Rust strategy and bumps the npm manifest with Cargo. Its draft release keeps the previous public latest available while artifacts are prepared.
5. For a failed publication, rerun **failed jobs of the same workflow run** within the signed artifact's 30-day retention. All three destinations consume that same artifact. Existing files or registry versions must compare byte-for-byte, and a mismatch stops the job. The npm launcher goes last. A lost signed artifact or conflicting immutable version requires maintainer investigation before continuing.

## Distribution review evidence

The following crosswalk groups the public S2 fixes by observable failure. The row numbers are local to this document. The original numbered review was not attached to the forgemap issue or upstream PR. The maintainer can reconcile its original identifiers during sign-off. Upstream commit references below belong to [gitignore-sync PR #52](https://github.com/kirchDev/gitignore-sync/pull/52).

| Row | Upstream finding or failure                                                                                 | forgemap evidence                                                                                                             |
| --- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 1   | Mutable installer supplies its own trust anchor (`6786ea62`)                                                | The install command fetches a complete file at an independently selected commit SHA.                                          |
| 2   | Interrupted download executes a partial script or overwrites a project file (`5587850c`)                    | Private temp directory, download completes before invocation, final-line entry point.                                         |
| 3   | Unsigned or placeholder releases proceed (`756d768a`)                                                       | Release draft, preflight on key ID and all public key copies, installer placeholder test.                                     |
| 4   | Mutable latest or malformed version reaches paths (`c4ace306`, `00140321`)                                  | Installer resolves latest once, checks the canonical redirect and validates a single version before constructing URLs.        |
| 5   | Older genuinely signed bytes replay under a different tag (`5de10e72`)                                      | Exact signed tag, filename and digest in installer and publisher. Replay fixture uses a real test key.                        |
| 6   | Missing, duplicate or corrupted checksum entry passes (`bf041131`)                                          | Signed complete manifest, exact staged file set and canonical digest list, unique installer lookup.                           |
| 7   | Failed verifier falls back to weaker verification (`c4ace306`)                                              | Standalone install requires minisign. A failed verification exits before extraction.                                          |
| 8   | Attestation accepts an unrelated builder or source revision (`00140321`)                                    | Publication pins signer workflow, source commit and hosted runner in `publish.py`.                                            |
| 9   | Another subject in a multi-platform attestation passes (`b956cb48`)                                         | Publication checks the verified statement's subject name and SHA-256 together.                                                |
| 10  | Predictable staging or partial replacement damages an install (`c4ace306`)                                  | Private same-directory staging, executable version probe before atomic rename. Failure fixture retains existing bytes.        |
| 11  | Writable ancestors or symlink traversal bypass destination checks (`5db4529d`, `3d687cfa`)                  | Resolve the physical path once. Check directory owners and group/world write bits through the root.                           |
| 12  | Permission failure encourages an elevated install (`572a4362`)                                              | User-owned default and writable directory hint. Installer never elevates privileges.                                          |
| 13  | Short alias overwrites another command (`c4ace306`)                                                         | Inapplicable. forgemap exposes one binary and creates no alias.                                                               |
| 14  | A cache hit bypasses verification (`00140321`)                                                              | No consumer Action or persistent executable cache. Each publishing job revalidates the signed artifact after download.        |
| 15  | Action input injection or an unsupported action version selects another executable (`00140321`, `998ca3f6`) | Inapplicable to a consumer Action. The CLI installer accepts a validated version and quotes destination paths.                |
| 16  | Flat npm dependency resolution runs a different release (`5dd9db75`)                                        | Four exact optional pins, launcher checks package name and version. Local tarball and wrong-name/version fixtures cover both. |
| 17  | npm rebuilds or downloads mutable public release bytes (`bf041131`)                                         | Stage derives all four npm binaries from this run's archives and signs the actual registry tarballs.                          |
| 18  | Signing key leaks into other steps or unnecessary token permissions (`1a1b07f7`)                            | Bitwarden step output, signing-step-only environment, private key file, job-scoped OIDC and attestations permissions.         |
| 19  | Latest or major alias advances before artifacts are signed (`756d768a`)                                     | Draft and force-tag creation, major alias disabled, publish only after signing, verification and attachment.                  |
| 20  | Install or build selects an unpinned version or third-party binary (`bd06e53c`, `d17a80d8`)                 | Rust 1.100.1, Cargo.lock, immutable Action SHAs, explicit binstall URL and signed-only installation instructions.             |
| 21  | A noninteractive signer hangs or signs with the wrong key (`af9cc144`)                                      | Signing has no interactive stdin, encrypted keys are rejected, every signature verifies with the committed public key.        |

Run `python3 -m unittest discover -s scripts/distribution -v` with Python 3.11+, minisign, Node and npm. The suite uses temporary keys, a local installer transport and offline package fixtures. Required port CI continues to run the TypeScript gate and Rust fixture parity against v0.14.0.
