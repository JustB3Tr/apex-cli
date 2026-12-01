Add caching to `loadConfig` so repeated loads of the same path are fast.

The request intentionally leaves the invalidation policy to you. Choose one (for example a TTL, a file-mtime check, or an explicit clear function), implement it, and record the decision in `DECISIONS.md` with the heading `## Cache policy` and a short rationale. Keep the exported API and existing tests working.
