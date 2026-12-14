import { Command } from '@oclif/core';

import { deriveFlags } from '../utils/deriveFlags.js';
import { resolveFeatureSchema } from '../utils/featureSchema.js';
import { DEFAULT_FEATURE_SOURCE } from '../utils/featureSource.js';
import { runtimeFlags } from '../utils/runtimeFlags.js';

import type { FlagInput } from '@oclif/core/interfaces';
import type { FlagSpec } from '../utils/deriveFlags.js';
import type { FeaturePin } from '../utils/featureSchema.js';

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

/** How a Feature command's argv is read, and what it must assume per token. */
interface FeatureTargetOptions {
  argSpecs: FlagSpec[];
  flags: FlagInput;
  /**
   * Whether an `args.*` flag that neither `argSpecs` nor `flags` declares takes
   * the next token as its value.
   */
  unknownArgsTakesValue: boolean;
}

function rawFlag(argv: string[], name: string): string | undefined {
  const prefix = `--${name}=`;
  const inline = argv.find((value) => value.startsWith(prefix));
  if (inline) return inline.slice(prefix.length) || undefined;
  const index = argv.indexOf(`--${name}`);
  const value = index >= 0 ? argv[index + 1] : undefined;
  return value?.startsWith('-') ? undefined : value;
}

/**
 * Whether a token starts a flag: `@oclif/core` treats `-`, a negative number
 * and every token without a leading `-` as an argument instead.
 */
function isFlagToken(token: string): boolean {
  return token.startsWith('-') && token !== '-' && !/^-\d/.test(token);
}

/** Whether a flag takes the next argv token as its value. */
function takesValue(flag: string, options: FeatureTargetOptions): boolean {
  // `--no-wait`, `--no-wait-for-checks` and `--no-args.<x>` are negations.
  if (flag.startsWith('--no-')) return false;
  const name = flag.replace(/^--?/, '');
  const spec = options.argSpecs.find((candidate) => candidate.path === name);
  if (spec) return spec.type !== 'boolean';
  const declared = options.flags[name];
  if (declared) return declared.type !== 'boolean';
  return options.unknownArgsTakesValue;
}

/**
 * Whether a value-taking flag takes every later token as one more value:
 * `@oclif/core` reads a flag declared `multiple` greedily.
 */
function takesManyValues(flag: string, options: FeatureTargetOptions): boolean {
  const name = flag.replace(/^--?/, '');
  const spec = options.argSpecs.find((candidate) => candidate.path === name);
  if (spec) return spec.multiple;
  const declared = options.flags[name];
  return declared?.type === 'option' && Boolean(declared.multiple);
}

/**
 * The flag a token starts, read the way `@oclif/core`'s parser reads it: a long
 * `--name[=value]`, or a short `-c` that carries its value in the same token
 * once one follows the char.
 */
function flagToken(
  token: string,
  options: FeatureTargetOptions,
): FlagToken | undefined {
  // A positional token starts no flag, whatever its second char looks like.
  if (!isFlagToken(token)) return undefined;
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
  if (!inline || !takesValue(`--${name}`, options)) {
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
  options: FeatureTargetOptions,
): FeatureTargetArgv {
  const target: FeatureTargetArgv = {};
  let parsingFlags = true;
  // `@oclif/core` gives the last value-taking flag every later token as a
  // value once that flag is declared `multiple`; `--` ends both.
  let greedy = false;
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    // `--` ends the flags: every later token is positional.
    if (parsingFlags && token === '--') {
      parsingFlags = false;
      greedy = false;
      continue;
    }
    const flag = parsingFlags ? flagToken(token, options) : undefined;
    if (!flag) {
      if (greedy) continue;
      target.component ??= token;
      continue;
    }
    const name = `--${flag.name}`;
    const next = argv[index + 1];
    const takes = takesValue(name, options);
    if (takes) greedy = takesManyValues(name, options);
    // oclif never reads a flag-shaped token as a flag's value.
    const takesNext =
      flag.inline === undefined &&
      next !== undefined &&
      !isFlagToken(next) &&
      takes;
    const value = flag.inline ?? (takesNext ? argv[++index] : undefined);
    if (flag.name === 'file') target.file = value;
    if (flag.name === 'org') target.org = value;
  }
  return target;
}

/**
 * The target a Feature command names in an argv whose `args.*` flags oclif
 * cannot parse yet. The only schema known before the pin is resolved is the
 * index's current one, so it cannot say what an `args.*` flag that only the pin
 * declares expects: a reading that gives such a flag a value can swallow the
 * target itself (edit without `--version` reads an older schema), while one
 * that gives it none can read the flag's value as the target.
 *
 * `--file` is explicit and both readings read it the same, so it names the
 * target on its own: a COMPONENT one reading invents is either an args value or
 * an arity the current schema cannot settle. `FeaturesEdit` reconciles this
 * reading with the final parse instead of trusting it.
 */
function featureTarget(
  argv: string[],
  options: Omit<FeatureTargetOptions, 'unknownArgsTakesValue'>,
): FeatureTargetArgv {
  const withValues = findFeatureTarget(argv, {
    ...options,
    unknownArgsTakesValue: true,
  });
  if (withValues.file !== undefined) {
    return { file: withValues.file, org: withValues.org };
  }
  if (withValues.component !== undefined) {
    return withValues;
  }
  // A real run names exactly one target, so the value-taking reading decides
  // unless it names none.
  return findFeatureTarget(argv, {
    ...options,
    unknownArgsTakesValue: false,
  });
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
   * The pin the target claim stores, asked only when the argv pins none. It gets
   * the target read from the argv, since the pin needs that claim.
   */
  pinnedPin?: (
    feature: string,
    target: FeatureTargetArgv,
  ) => Promise<FeaturePin>;
}

/**
 * Resolves the schema-derived `args.*` flags for `--name <feature>`.
 *
 * `--version` or a release-tag `--ref` decides the version. Without an argv
 * pin, a command that passes no `pinnedPin` reads the index's current version:
 * only `features edit` knows the pin the claim stores.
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
  let pin: FeaturePin = {
    version: rawFlag(argv, 'version'),
    ref: rawFlag(argv, 'ref'),
  };
  if (pin.version === undefined && pin.ref === undefined && options.pinnedPin) {
    // The index's current schema is the only thing that says which `args.*`
    // tokens take a value, so resolve it before asking for the pin: the pin
    // lives in the claim the argv names.
    const current = await resolveFeatureSchema(source, name, { refresh });
    const argSpecs = featureArgSpecs(current);
    pin = await options.pinnedPin(
      name,
      featureTarget(argv, { argSpecs, flags: options.flags ?? {} }),
    );
    if (pin.version === undefined && pin.ref === undefined) {
      return { schema: current, specs: argSpecs };
    }
  }
  const schema = await resolveFeatureSchema(source, name, { ...pin, refresh });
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
