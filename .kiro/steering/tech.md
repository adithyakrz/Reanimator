# Tech rules
- TypeScript on Node 20+, npm only. Tests: Vitest and fast-check.
- Do not add runtime dependencies without asking. Allowed: typescript, fast-check, semver.
- Package code under test must only ever run through the Sandbox (child process). Never require() it in the main process.
- Keep functions small and pure where possible. Pipeline logic lives in src/pipeline, not in cli or server.
- After each task run `npm test` and fix failures before finishing.