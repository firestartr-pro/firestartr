import YAML, { type Node } from 'yaml';

import { isRecord } from './isRecord.js';
import { serializeClaim } from '../claims/keyOrdering.js';

/** Where a value in a claim `create` builds comes from. */
export type FieldOrigin = 'flag' | 'schema-default' | 'derived' | 'org-default';

export interface ClaimField {
  path: string;
  value: unknown;
  origin: FieldOrigin;
}

export interface ClaimFieldInputs {
  claim: Record<string, unknown>;
  /** Dotted paths of the flags the user passed on the command line. */
  flagPaths?: readonly string[];
  /** Dotted paths of the flags filled from a schema default. */
  defaultPaths?: readonly string[];
  /** The claim with Claims-repo defaults applied; undefined without them. */
  merged?: Record<string, unknown>;
}

export interface ClaimOriginFlags {
  flagPaths: string[];
  defaultPaths: string[];
}

function ownerPath(path: string): string {
  return path.endsWith('.json') ? path.slice(0, -'.json'.length) : path;
}

function owns(path: string, owners: readonly string[]): boolean {
  return owners.some((owner) => {
    const base = ownerPath(owner);
    return path === base || path.startsWith(`${base}.`);
  });
}

/** Every leaf of a claim as `diffClaims` names it: arrays and empty objects are one field. */
function leaves(value: unknown, prefix = ''): Array<[string, unknown]> {
  if (isRecord(value)) {
    const keys = Object.keys(value);
    if (keys.length === 0 && prefix) return [[prefix, value]];
    return keys.flatMap((key) =>
      leaves(value[key], prefix ? `${prefix}.${key}` : key),
    );
  }
  return [[prefix, value]];
}

/**
 * Attributes every field of a built claim to its origin: a flag the user
 * passed, a schema default, a value the CLI derived, or one the Claims repo
 * defaults add (only when `merged` is given).
 */
export function claimFields(input: ClaimFieldInputs): ClaimField[] {
  const { claim, flagPaths = [], defaultPaths = [], merged } = input;
  const claimPaths = new Set(leaves(claim).map(([path]) => path));

  return leaves(merged ?? claim).map(([path, value]) => {
    if (!claimPaths.has(path) && merged) {
      return { path, value, origin: 'org-default' };
    }
    if (owns(path, flagPaths)) return { path, value, origin: 'flag' };
    if (owns(path, defaultPaths)) {
      return { path, value, origin: 'schema-default' };
    }
    return { path, value, origin: 'derived' };
  });
}

function setKeyComment(
  doc: YAML.Document,
  path: string[],
  origin: FieldOrigin,
): void {
  const parent =
    path.length === 1 ? doc.contents : doc.getIn(path.slice(0, -1), true);
  if (!YAML.isMap(parent)) return;
  const key = path[path.length - 1];
  const pair = parent.items.find((item) =>
    YAML.isScalar(item.key) ? String(item.key.value) === key : false,
  );
  if (pair && YAML.isScalar(pair.key)) pair.key.comment = ` ${origin}`;
}

/**
 * Renders the claim with each leaf line ending in a `# <origin>` comment, so
 * a preview diff can label every value it shows. An array is one field, so its
 * origin lands on the key line that introduces it.
 */
export function annotateClaimFields(
  claim: Record<string, unknown>,
  fields: readonly ClaimField[],
): string {
  const doc = YAML.parseDocument(serializeClaim(claim));
  for (const field of fields) {
    const path = field.path.split('.');
    const node = doc.getIn(path, true) as Node | null | undefined;
    if (YAML.isSeq(node)) {
      setKeyComment(doc, path, field.origin);
    } else if (node) {
      node.comment = ` ${field.origin}`;
    }
  }
  return doc.toString({ lineWidth: 120 });
}
