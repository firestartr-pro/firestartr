import { Command } from '@oclif/core';

import { deriveFlags } from '../utils/deriveFlags.js';
import { resolveFeatureSchema } from '../utils/featureSchema.js';
import { DEFAULT_FEATURE_SOURCE } from '../utils/featureSource.js';
import { runtimeFlags } from '../utils/runtimeFlags.js';

import type { FlagInput } from '@oclif/core/interfaces';
import type { FlagSpec } from '../utils/deriveFlags.js';

/** The fixed Feature-reference fields every Feature command accepts. */
export const FEATURE_REFERENCE_SPECS: FlagSpec[] = [
  { path: 'name', type: 'string', required: true, multiple: false },
  { path: 'version', type: 'string', required: false, multiple: false },
  { path: 'ref', type: 'string', required: false, multiple: false },
  { path: 'repo', type: 'string', required: false, multiple: false },
];

export interface ResolvedFeatureArgs {
  schema: Record<string, unknown>;
  specs: FlagSpec[];
}

/**
 * The target a Feature command names in its argv: the positional COMPONENT,
 * `--file` and `--org`.
 */
export interface FeatureTargetArgv {
  component?: string;
  file?: string;
  org?: string;
}

/** A flag token, with the value written in the same token when it has one. */
interface FlagToken {
  name: string;
  inline?: string;
}

function rawFlag(argv: string[], name: string): string | undefined {
  const prefix = `--${name}=`;
  const inline = argv.find((value) => value.startsWith(prefix));
  if (inline) return inline.slice(prefix.length) || undefined;
  const index = argv.indexOf(`--${name}`);
  const value = index >= 0 ? argv[index + 1] : undefined;
  return value?.startsWith('-') ? undefined : value;
}

/** Whether a flag takes the next argv token as its value. */
function takesValue(
  flag: string,
  argSpecs: FlagSpec[],
  flags: FlagInput,
): boolean {
  // `--no-wait`, `--no-wait-for-checks` and `--no-args.<x>` are negations.
  if (flag.startsWith('--no-')) return false;
  const name = flag.replace(/^--?/, '');
  const spec = argSpecs.find((candidate) => candidate.path === name);
  if (spec) return spec.type !== 'boolean';
  return flags[name]?.type !== 'boolean';
}

/**
 * The flag a token starts, read the way `@oclif/core`'s parser reads it: a long
 * `--name[=value]`, or a short `-c` that carries its value in the same token
 * once one follows the char.
 */
function flagToken(
  token: string,
  options: { argSpecs: FlagSpec[]; flags: FlagInput },
): FlagToken | undefined {
  if (token.startsWith('--')) {
    const [name, ...inline] = token.slice(2).split('=');
    if (!name) return undefined;
    return inline.length > 0 ? { name, inline: inline.join('=') } : { name };
  }
  const [, char] = token;
  const declared = Object.entries(options.flags).find(
    ([, flag]) => flag.char === char,
  );
  if (!declared) return undefined;
  const [name] = declared;
  // `-f=v` and `-fv` both carry the value in the token; a boolean short flag
  // takes none, and oclif re-parses what follows it as flags of its own.
  const inline = token.slice(token[2] === '=' ? 3 : 2);
  if (!inline || !takesValue(`--${name}`, options.argSpecs, options.flags)) {
    return { name };
  }
  return { name, inline };
}

/**
 * Reads the target a Feature command names in an argv whose `args.*` flags
 * oclif cannot parse yet. Only the schema says which `args.*` flags are
 * booleans, so `argSpecs` answers first and `flags` covers the rest.
 */
function findFeatureTarget(
  argv: string[],
  options: { argSpecs: FlagSpec[]; flags: FlagInput },
): FeatureTargetArgv {
  const target: FeatureTargetArgv = {};
  let parsingFlags = true;
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    // `--` ends the flags: every later token is positional.
    if (parsingFlags && token === '--') {
      parsingFlags = false;
      continue;
    }
    const flag = parsingFlags ? flagToken(token, options) : undefined;
    if (!flag) {
      target.component ??= token;
      continue;
    }
    const name = `--${flag.name}`;
    const value =
      flag.inline ??
      (takesValue(name, options.argSpecs, options.flags)
        ? argv[++index]
        : undefined);
    if (flag.name === 'file') target.file = value;
    if (flag.name === 'org') target.org = value;
  }
  return target;
}

/** The `args.*` flag specs a Feature schema derives, plus the raw JSON one. */
function featureArgSpecs(schema: Record<string, unknown>): FlagSpec[] {
  return [
    {
      path: 'args.json',
      type: 'string',
      required: false,
      description: 'Raw JSON object for all Feature args',
      multiple: false,
    },
    ...deriveFlags(schema, 'args'),
  ];
}

export interface FeatureArgsOptions {
  /** The command's own flags, whose booleans take no value in the argv. */
  flags?: FlagInput;
  /**
   * The version the target claim pins, asked only when the argv pins none. It
   * gets the target read from the argv, since the pin needs that claim.
   */
  pinnedVersion?: (
    feature: string,
    target: FeatureTargetArgv,
  ) => Promise<string | undefined>;
}

/**
 * Resolves the schema-derived `args.*` flags for `--name <feature>`.
 *
 * `--version` decides the version. A `--ref` pin is a git reference, not a
 * version, so the Feature index decides, as it does for a command that passes
 * no `pinnedVersion`: only `features edit` knows the version the claim pins.
 */
export async function resolveFeatureArgs(
  argv: string[],
  options: FeatureArgsOptions = {},
): Promise<ResolvedFeatureArgs | undefined> {
  const name = rawFlag(argv, 'name');
  if (!name) return undefined;
  const sourceFlag = rawFlag(argv, 'source');
  if (
    !sourceFlag &&
    argv.some((value) => value === '--source' || value === '--source=')
  ) {
    return undefined;
  }
  const source = sourceFlag ?? DEFAULT_FEATURE_SOURCE;
  const refresh = argv.includes('--refresh');
  let version = rawFlag(argv, 'version');
  if (
    version === undefined &&
    rawFlag(argv, 'ref') === undefined &&
    options.pinnedVersion
  ) {
    // The index's current schema is the one `main` resolves, and it is the only
    // thing that says which `args.*` tokens take a value, so resolve it before
    // asking for the pin: the pin lives in the claim the argv names.
    const current = await resolveFeatureSchema(source, name, { refresh });
    const argSpecs = featureArgSpecs(current);
    version = await options.pinnedVersion(
      name,
      findFeatureTarget(argv, { argSpecs, flags: options.flags ?? {} }),
    );
    if (version === undefined) return { schema: current, specs: argSpecs };
  }
  const schema = await resolveFeatureSchema(source, name, { version, refresh });
  return { schema, specs: featureArgSpecs(schema) };
}

/**
 * Installs the static flags plus the schema-derived `args.*` flags on a
 * command class. Shared by `FeatureSchemaCommand.init` and the Help class so
 * `fs-forge help features:add --name x` shows the same flags as a real run.
 */
export function applyDynamicFeatureFlags(
  commandClass: typeof Command & { FLAG_SPECS?: FlagSpec[] },
  argv: string[],
  options: { applyDefaults: boolean; resolved: ResolvedFeatureArgs },
): void {
  const staticFlags = Object.fromEntries(
    Object.entries(commandClass.flags).filter(
      ([name]) => !name.startsWith('args.'),
    ),
  );
  commandClass.flags = {
    ...staticFlags,
    ...runtimeFlags(
      options.resolved.specs,
      options.applyDefaults &&
        !argv.some((value) => value.startsWith('--args.json')),
    ),
  };
  commandClass.FLAG_SPECS = [
    ...FEATURE_REFERENCE_SPECS,
    ...options.resolved.specs,
  ];
}
