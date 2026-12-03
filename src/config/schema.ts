export type ForgeType = 'github' | 'gitlab' | 'gitea' | 'codeberg' | 'git';

export type GitProtocol = 'ssh' | 'https';

export interface BaseForgeConfig {
  type: ForgeType;
  host: string;
  dir: string;
  /**
   * Clone protocol for this forge, overriding the top-level `protocol`.
   * Honoured by the `git`, `github` and `gitlab` adapters.
   */
  protocol?: GitProtocol;
}

export interface GitHubForgeConfig extends BaseForgeConfig {
  type: 'github';
}

export interface GitLabForgeConfig extends BaseForgeConfig {
  type: 'gitlab';
}

export interface GiteaForgeConfig extends BaseForgeConfig {
  type: 'gitea';
}

export interface CodebergForgeConfig extends BaseForgeConfig {
  type: 'codeberg';
}

export interface GitForgeConfig extends BaseForgeConfig {
  type: 'git';
}

export type ForgeConfig =
  | GitHubForgeConfig
  | GitLabForgeConfig
  | GiteaForgeConfig
  | CodebergForgeConfig
  | GitForgeConfig;

export interface ForgeMapConfig {
  root: string;
  defaultForge: string;
  /**
   * Clone protocol for every forge without a `protocol` of its own. Unset, a
   * `git` forge clones over SSH and `github` / `gitlab` leave the choice to
   * `gh` / `glab`.
   */
  protocol?: GitProtocol;
  forges: Record<string, ForgeConfig>;
}

export type ForgeMapUserConfig = Partial<ForgeMapConfig> & {
  forges?: Record<string, ForgeConfig>;
};
