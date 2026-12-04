// One pass over a template value, so an escaped `$${{` is never read as the
// start of a ref. Alternatives, in order:
//   1. `$${{`                                  escape for a literal `${{`
//   2. `${{ ref:secretsclaim:<claim>:<key> }}` a reference
//   3. `{{`                                    a stray opener in static text
//   4. `{` right before a `${{`                a lone brace that would otherwise
//                                              fuse with the ref's `{{` into `{{{`
const TOKEN =
  /\$\$\{\{|\$\{\{\s*ref:secretsclaim:([a-zA-Z0-9_-]+):([a-zA-Z0-9_-]+)\s*\}\}|\{\{|\{(?=\$\{\{)/g;

// The External Secrets engine evaluates static text too, so a literal `{{`
// is emitted as a Go-template string action that prints `{{`.
const LITERAL_OPENER = '{{ "{{" }}';
const LITERAL_BRACE = '{{ "{" }}';

export interface SecretRef {
  raw: string;
  claim: string;
  key: string;
}

/**
 * Lists every `${{ ref:secretsclaim:<claim>:<key> }}` in a template value.
 * An escaped `$${{ ref:... }}` is plain text, not a ref.
 */
export function findSecretRefs(value: string): SecretRef[] {
  return [...value.matchAll(TOKEN)]
    .filter(([, claim]) => claim !== undefined)
    .map(([raw, claim, key]) => ({ raw, claim, key }));
}

/**
 * Turns every `${{ ref:secretsclaim:<claim>:<key> }}` in a template value
 * into the External Secrets template placeholder for that key.
 *
 * Escaping: only the `${{` opener is special. A single-brace `${VAR}` passes
 * through untouched. `$${{` produces a literal `${{`, and any other `{{` in
 * static text is emitted as a literal `{{`, so the operator never evaluates it.
 * A lone `{` right before a ref is emitted as a literal `{` too, because
 * `{{{ index . "k" }}` is not valid Go-template syntax.
 *
 * Key names are always indexed (`{{ index . "my-key" }}`) because
 * `{{ .my-key }}` is not valid Go-template syntax for names with `-`.
 */
export function interpolateSecretRefs(value: string): string {
  return value.replace(TOKEN, (match, _claim: string, key: string) => {
    if (key !== undefined) return `{{ index . "${key}" }}`;
    if (match === '$${{') return `$${LITERAL_OPENER}`;
    if (match === '{') return LITERAL_BRACE;
    return LITERAL_OPENER;
  });
}
