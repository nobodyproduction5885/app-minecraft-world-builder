# World Builder

**Fun project · Creative sandbox** · Source under review

Design arena layouts offline and export a Bedrock behavior pack from a build manifest.

[Current scope](docs/STATUS.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

## Try a small example

Start with [`examples/four-base-war-1.0.2.world.manifest.json`](examples/four-base-war-1.0.2.world.manifest.json).

Check arena dimensions and spawn positions in the manifest. Preview the compiled layout before deployment. Back up the world and test the behavior pack on a disposable copy.

## Scope and data

The build creates a Bedrock behavior pack. A saved world and in-game testing are separate. Use a disposable world for the first trial.

Use fictional inputs in a separate workspace. Keep credentials, personal data, exports and backups outside the checkout.

## Check the source

Use Node 24.18 or a compatible later 24.x release and npm. See [package scripts](package.json) for the available checks. Start in a clean checkout at the repository root.

```sh
npm ci --ignore-scripts
npm run build
```

These checks cover selected components. See [validation boundaries](docs/STATUS.md) before using the results to assess a release.

## License

[MIT](LICENSE) applies to the original project material. Third-party components retain their own terms.
