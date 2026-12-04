import type { ForgeMapUserConfig } from './schema.ts';

export type {
  ForgeMapConfig,
  ForgeMapUserConfig,
  ForgeConfig,
  ForgeType
} from './schema.ts';

/** @deprecated Use a YAML or JSON config. Run `forgemap config migrate` to convert a module. */
export function defineForgeMapConfig(
  config: ForgeMapUserConfig
): ForgeMapUserConfig {
  return config;
}
