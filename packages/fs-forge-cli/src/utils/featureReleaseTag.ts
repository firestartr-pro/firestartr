/** A Feature ref names either a moving major or an exact published version. */
export function parseFeatureReleaseTag(
  name: string,
  ref: string,
): { major: number; exact?: string } | undefined {
  const prefix = `${name}-v`;
  if (!ref.startsWith(prefix)) return undefined;

  const version = ref.slice(prefix.length);
  const match = /^(\d+)(\.\d+\.\d+)?$/.exec(version);
  if (!match) return undefined;

  const major = Number(match[1]);
  return match[2] === undefined ? { major } : { major, exact: version };
}
