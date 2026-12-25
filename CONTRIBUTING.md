# Contributing

Thanks for helping improve ReproPocket. Keep changes small, testable, and compatible with Node.js 22.20 or newer.

## Development

```sh
npm test
node src/cli.js --help
```

Add a regression test for behavior changes. Do not add runtime dependencies without documenting the reason and license. Never include real credentials, private logs, or personal data in fixtures.

## Pull requests

Describe the user problem, the change, and the commands used to verify it. For security reports involving a live credential or exploitable issue, do not publish the sensitive details in a public issue.
