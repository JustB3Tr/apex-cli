Add a `--limit N` flag to the CLI in src/cli.js.

Contract:
- Default behavior stays the same: `node src/cli.js 1 2 3` prints `6`.
- `node src/cli.js --limit 2 1 2 3` sums only the first two numbers and prints `3`.
- `--limit` must be followed by a positive integer. Missing or invalid values exit with code 2 and print `--limit requires a positive integer` to stderr.
- Non-numeric positional arguments keep exiting with code 2 and must not be summed.
- With `--limit 2` and no numbers, print `0`.

Update tests if useful, and make npm test pass.
