# World Builder · Current scope

Design arena layouts offline and export a Bedrock behavior pack from a build manifest.

The build creates a Bedrock behavior pack. A saved world and in-game testing are separate. Use a disposable world for the first trial.

## Validation boundaries

Start with the [source instructions](../README.md) and the [example or implementation](../examples/four-base-war-1.0.2.world.manifest.json). Compare the observed result with the expected behavior before relying on it.

Run `python scripts/check-public-source.py` with Python 3.10 or later for an offline link and inventory check. It does not install dependencies, start a service or validate application behavior.

## Roadmap and limits

The status labels below come from source or project notes. A TODO records an idea without a delivery date or commitment.

- **Scope** · The build produces a behavior pack. In-game execution is separate. [Source](../apps/cli/mwb.mjs)

## Test references

- [`tests/build/standalone.test.mjs`](../tests/build/standalone.test.mjs)
- [`tests/core.test.mjs`](../tests/core.test.mjs)
- [`tests/native-bridge.test.mjs`](../tests/native-bridge.test.mjs)

## Reporting results

Record the commit, operating system, tool versions, exact command and observed output. Distinguish source checks from interactive use, installation and release qualification. Mark checks that require unavailable inputs as unverified.
