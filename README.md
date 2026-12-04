# Mimar installer

The installer for [Mimar](https://github.com/mimarjs/framework), published on npm as `create-mimar`. It creates a new application from the skeleton in [mimarjs/mimar](https://github.com/mimarjs/mimar):

```bash
npm create mimar@latest my-app
```

`pnpm create mimar my-app`, `yarn create mimar my-app` and `bun create mimar my-app` do the same: each package manager turns `create mimar` into the package `create-mimar`.

> **Status: pre-alpha.** Until Mimar's first alpha the installer only says that it is not available yet.

The installer is versioned on its own, apart from the `mimar` package: it only copies the skeleton, and the application then depends on the version of `mimar` that the skeleton names. Once an application exists, its own `mimar` command (from the `mimar` package) does the rest.

## License

MIT. See [LICENSE](LICENSE).
