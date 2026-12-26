# ReproPocket

[![ci](https://github.com/xuange-hu/repro-pocket/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/xuange-hu/repro-pocket/actions/workflows/ci.yml) [![v1](https://img.shields.io/badge/tag-v1-blue)](https://github.com/xuange-hu/repro-pocket/releases/tag/v1) [![tests](https://img.shields.io/badge/tests-9%20passed-brightgreen)](https://github.com/xuange-hu/repro-pocket/actions/workflows/ci.yml)

Create a local, reviewable bundle that helps another developer reproduce a bug.

ReproPocket records environment metadata, a reproduction command you provide, selected text files, and an optional log. It redacts a small set of common secret patterns, writes the bundle outside the source repository, and never runs the reproduction command.

## Quick start

Requirements: Node.js 22.20 or newer. Git is optional and only supplies repository metadata.

~~~sh
git clone https://github.com/xuange-hu/repro-pocket.git
cd repro-pocket
npm test
~~~

## Capture a bug report

Run the command from the target repository. In this example, the ReproPocket checkout is a sibling directory. Replace `../repro-pocket` with its actual path. The destination can be a new directory or a `.zip` file:

```sh
node ../repro-pocket/src/cli.js capture \
  --root . \
  --out ../repro-issue-42.zip \
  --command "npm test -- auth" \
  --log test-output.txt \
  --include src/auth.ts \
  --include package.json
```

`--out` must name a new path outside the repository. A `.zip` suffix creates a shareable ZIP archive. Other names create a directory. `--command` is recorded as text only; ReproPocket never executes it. `--log` and `--include` paths must point to regular, non-symlink files inside the repository.

Use `--preview` instead of `--out` to print the manifest and redaction counts without creating a folder.

The output contains:

```text
repro-issue-42/
  README.md
  manifest.json
  files/
  logs/
```

Nested log paths are preserved under `logs/`, which allows multiple files with the same basename to coexist. The ZIP uses the standard stored format without compression. Its contents can be reviewed with common archive tools.

## Privacy and safety

- All processing is local. The tool makes no network requests.
- Environment variables are not collected.
- Only files supplied with `--include` and `--log` are considered.
- Input files are limited to 1 MB each and 5 MB total text.
- Binary files and symlinks are skipped or rejected.
- Common private-key, GitHub token, AWS access-key, and credential-assignment patterns are redacted.
- Secret scanning is heuristic. Review the bundle before sharing; it can miss credentials and can redact ordinary example values.
- Existing output directories are never overwritten.

## Current limits

The first version bundles inputs; it does not create a container image or promise byte-for-byte reproduction across machines. Runtime and Git metadata help a maintainer identify differences. Language-specific environment capture and archive signing can be added after validating the bundle format with maintainers.

ReproPocket is a local bundle builder. It does not host issues, execute the reproduction command, or claim to make an environment deterministic. The reporter chooses the files and reviews the resulting bundle before sharing.

## License

MIT

See the [Chinese quick start](docs/zh-CN.md). Contributions and bug reports are welcome through GitHub Issues. Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.
