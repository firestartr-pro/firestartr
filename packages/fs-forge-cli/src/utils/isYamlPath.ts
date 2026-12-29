/** True for a path ending in `.yaml` or `.yml`. */
export function isYamlPath(path: string): boolean {
  return path.endsWith('.yaml') || path.endsWith('.yml');
}
