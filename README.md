# create-mimar

The installer for [Mimar](https://github.com/mimarjs/framework). It creates a new application from the skeleton in [mimarjs/mimar](https://github.com/mimarjs/mimar):

```bash
npm create mimar@latest my-app
```

> **Status: pre-alpha.** Until Mimar's first alpha the installer only says that it is not available yet.

The installer is versioned on its own, apart from the `mimar` package: it only copies the skeleton, and the application then depends on the version of `mimar` that the skeleton names. Once an application exists, its own `mimar` command (from the `mimar` package) does the rest.

## License

MIT. See [LICENSE](LICENSE).
