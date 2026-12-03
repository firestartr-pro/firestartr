import YAML, { type Node } from 'yaml';

import { isRecord } from './isRecord.js';
import { serializeClaim } from '../claims/keyOrdering.js';

/** Where a value in a claim `create` builds comes from. */
type FieldOrigin = 'flag' | 'schema-default' | 'derived' | 'org-default';

export interface ClaimField {
  path: string;
  value: unknown;
  origin: FieldOrigin;
}

interface ClaimFieldInputs {
  claim: Record<string, unknown>;
  /** Dotted paths of the flags the user passed on the command line. */
  flagPaths: readonly string[];
  /** Dotted paths of the flags filled from a schema default. */
  defaultPaths: readonly string[];
  /** The claim with Claims-repo defaults applied; undefined without them. */
  merged?: Record<string, unknown>;
}

export interface ClaimOriginFlags {
  flagPaths: string[];
  defaultPaths: string[];
}

/** A leaf's identity: its path segments, so a key containing a `.` stays one. */
function identity(segments: readonly string[]): string {
  return JSON.stringify(segments);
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

interface Leaf {
  /** The keys leading to the value, so a key containing a `.` stays one segment. */
  segments: string[];
  /** The leaf as `diffClaims` names it. */
  path: string;
  value: unknown;
}

interface LeafWithOrigin extends Leaf {
  origin: FieldOrigin;
}

/** A leaf holding nothing: `[]` or `{}`. */
function isEmptyContainer(value: unknown): boolean {
  if (Array.isArray(value)) return value.length === 0;
  return isRecord(value) && Object.keys(value).length === 0;
}

/** Every leaf of a claim as `diffClaims` names it: arrays and empty objects are one field. */
function leaves(value: unknown, segments: string[] = []): Leaf[] {
  const path = segments.join('.');
  if (isRecord(value)) {
    const keys = Object.keys(value);
    if (keys.length === 0 && segments.length > 0) {
      return [{ segments, path, value }];
    }
    return keys.flatMap((key) => leaves(value[key], [...segments, key]));
  }
  return [{ segments, path, value }];
}

/**
 * Attributes every field of a built claim to its origin: a flag the user
 * passed, a schema default, a value the CLI derived, or one the Claims repo
 * defaults add (only when `merged` is given).
 */
function attributedFields(input: ClaimFieldInputs): LeafWithOrigin[] {
  const { claim, flagPaths, defaultPaths, merged } = input;
  const claimLeaves = new Map(
    leaves(claim).map(
      ({ segments, value }) => [identity(segments), value] as const,
    ),
  );

  return leaves(merged ?? claim).map((leaf) => {
    const key = identity(leaf.segments);
    if (merged) {
      // A leaf the claim lacks is entirely a default, and so is one the claim
      // leaves empty: an array is a single field, so its elements arrive as
      // defaults without changing the leaf's path.
      if (!claimLeaves.has(key)) {
        return { ...leaf, origin: 'org-default' as const };
      }
      const claimValue = claimLeaves.get(key);
      if (isEmptyContainer(claimValue) && !isEmptyContainer(leaf.value)) {
        return { ...leaf, origin: 'org-default' as const };
      }
    }
    if (owns(leaf.path, flagPaths)) {
      return { ...leaf, origin: 'flag' as const };
    }
    if (owns(leaf.path, defaultPaths)) {
      return { ...leaf, origin: 'schema-default' as const };
    }
    return { ...leaf, origin: 'derived' as const };
  });
}

export function claimFields(input: ClaimFieldInputs): ClaimField[] {
  return attributedFields(input).map(({ path, value, origin }) => ({
    path,
    value,
    origin,
  }));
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
export function annotateClaimFields(input: ClaimFieldInputs): string {
  const claim = input.merged ?? input.claim;
  const doc = YAML.parseDocument(serializeClaim(claim));
  const originByLeaf = new Map(
    attributedFields(input).map(
      ({ segments, origin }) => [identity(segments), origin] as const,
    ),
  );
  for (const { segments } of leaves(claim)) {
    const origin = originByLeaf.get(identity(segments));
    if (!origin) continue;
    const node = doc.getIn(segments, true) as Node | null | undefined;
    if (YAML.isSeq(node)) {
      setKeyComment(doc, segments, origin);
    } else if (node) {
      node.comment = ` ${origin}`;
    }
  }
  return doc.toString({ lineWidth: 120 });
}
