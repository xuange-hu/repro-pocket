# Changelog

## 0.1.2

- Fix `--version` to report the package.json version (was stale at 0.1.0).
- Keep secret values containing `$&`/`$1` literal during redaction.
- Pin CI actions to commit SHAs and add regression tests.
- Accept multiple `--log` paths and preserve their repository-relative directories so same-named files do not collide.

## 0.1.1

- Keep command text containing Markdown fences inside the reproduction block.

## 0.1.0

- Create local reproduction bundles from explicitly selected files and logs.
- Redact common credential patterns and support manifest preview.
- Write the bundle as a directory or a shareable ZIP archive.
- Never execute the recorded reproduction command.
