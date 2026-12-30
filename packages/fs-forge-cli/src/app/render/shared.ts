import { parseFeatureReleaseTag } from '../../utils/featureReleaseTag.js';
import { parseRepoSlug } from '../dotFirestartr.js';

import type { AppServiceInput } from '../../schema/appInputs.js';

export function resolveServiceNames(
  service: AppServiceInput,
  org: string,
): string[] {
  if (service.service_names && service.service_names.length > 0) {
    return [...service.service_names];
  }
  const { name } = parseRepoSlug(service.repo, org);
  return [name];
}

export function preserveEol(rendered: string, existingContent: string): string {
  if (existingContent.includes('\r\n') && !/(?<!\r)\n/.test(existingContent)) {
    return rendered.replace(/\r?\n/g, '\r\n');
  }
  return rendered;
}

export function extractFeatureMajor(
  feature: { ref?: unknown; version?: unknown },
  featureName: string,
): number | undefined {
  if (typeof feature.ref === 'string') {
    const release = parseFeatureReleaseTag(featureName, feature.ref);
    if (release) return release.major;
  }
  if (typeof feature.version === 'string') {
    const match = /^v?(\d+)(?:\.\d+)*$/.exec(feature.version);
    if (match) return Number(match[1]);
  }
  return undefined;
}
