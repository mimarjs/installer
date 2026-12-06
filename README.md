# Mimar installer

The installer for [Mimar](https://github.com/mimarjs/framework), published on npm as `create-mimar`. It creates a new application from the latest release of the starter, [mimarjs/mimar](https://github.com/mimarjs/mimar):

```bash
npx create-mimar@latest my-app
```

`npm create mimar@latest my-app` does the same. So do `pnpm create mimar my-app`, `yarn create mimar my-app` and `bun create mimar my-app`, and the application is installed with the package manager that ran the installer. It needs Node.js 26.14 or newer.

> **Status: alpha.** Releases are 0.0.x, like Mimar's, and the installer's flags may change between them.

## What it does

1. Asks for the folder and the database, unless the flags give them.
2. Downloads the archive of the starter's latest GitHub release and unpacks it into the new folder, which must not exist or must be empty.
3. Writes `.env` from `.env.example`: the application's name (from the folder: `my-app` is `My App`), a new `APP_KEY`, and for PostgreSQL, MySQL or MariaDB a `DATABASE_URL` for a server on this machine. `.env.example` gets the name and the database too.
4. Installs the dependencies. With Yarn 2 or later the application gets `node_modules` (`nodeLinker: node-modules`).
5. Runs the migrations: always for SQLite, and for a database server when asked (the database must exist).
6. Makes a Git repository with a first commit, unless the folder is inside a repository already.
7. Prints what to run next.

A step that fails on your machine (a package manager that is not installed, a database server that is not running, Git without your name) does not undo the others: the installer says what to run by hand.

## Flags

| Flag                        | Does                                                                                                       |
| --------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `--db <name>`               | `sqlite` (the default), `pgsql`, `mysql` or `mariadb`                                                      |
| `--pm <name>`               | Install with `npm`, `pnpm`, `yarn` or `bun` instead of the package manager that ran the installer          |
| `--starter <name>`          | The starter: `react`, the only one for now                                                                 |
| `--no-install`              | Leave the dependencies uninstalled, and so the migrations unrun                                            |
| `--migrate`, `--no-migrate` | Run the migrations, or not, whatever the database                                                          |
| `--no-git`                  | Make no Git repository                                                                                     |
| `--no-interaction`          | Ask nothing: every question takes its default. Without a terminal nothing is asked either.                 |
| `--dev`                     | Start from the starter's main branch instead of its latest release                                         |
| `--from <file>`             | A starter archive on this machine, as `git archive --prefix=mimar/ --output starter.tar.gz HEAD` writes it |
| `--mimar <spec>`            | The `mimarjs` dependency to install: a version, or a packed framework (`mimarjs-0.0.1.tgz`)                |

Flags follow the folder: `npx create-mimar@latest my-app --db pgsql`. With `npm create` they go after `--`: `npm create mimar@latest my-app -- --db pgsql`.

The installer is versioned on its own, apart from the `mimarjs` package: it only copies the starter, and the application then depends on the version of `mimarjs` that the starter names. Once an application exists, its own `mimar` command does the rest.

## Developing

```bash
pnpm install
pnpm check
pnpm test
pnpm build
node bin/create-mimar.js my-app --from ../starter.tar.gz --mimar ../mimarjs-0.0.0.tgz
```

CI makes an application with each package manager on Linux, macOS and Windows from the starter's and the framework's main branches, then checks, tests and builds it.

## License

MIT. See [LICENSE](LICENSE).
