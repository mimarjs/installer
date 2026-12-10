# Mimar installer

The installer for [Mimar](https://github.com/mimarjs/framework), published on npm as `create-mimar`. It creates a new application from the latest release of the base application, [mimarjs/mimar](https://github.com/mimarjs/mimar), or of a starter kit:

```bash
npx create-mimar@latest my-app
```

`npm create mimar@latest my-app` does the same. So do `pnpm create mimar my-app`, `yarn create mimar my-app` and `bun create mimar my-app`, and the application is installed with the package manager that ran the installer. It needs Node.js 26.14 or newer.

> **Status: alpha.** Releases are 0.0.x, like Mimar's, and the installer's flags may change between them.

## Starter kits

The installer asks which starter kit to use, as `laravel new` does:

| Choice           | Repository                                                                  | Gives                                                                                                      |
| ---------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `none` (default) | [mimarjs/mimar](https://github.com/mimarjs/mimar)                           | The base application: Inertia, React, Vite and Tailwind CSS with the Welcome and Error pages, no sign-in   |
| `react`          | [mimarjs/react-starter-kit](https://github.com/mimarjs/react-starter-kit)   | The base application plus sign-in, registration, email verification, password reset, a dashboard, settings |
| `vue`            | [mimarjs/vue-starter-kit](https://github.com/mimarjs/vue-starter-kit)       | The same application as `react`, with its pages in Vue                                                     |
| `svelte`         | [mimarjs/svelte-starter-kit](https://github.com/mimarjs/svelte-starter-kit) | The same application as `react`, with its pages in Svelte                                                  |

The three kits have the same server code: handlers, routes, models, migrations and tests. Without a terminal, or with `--no-interaction`, the answer is `none`. Every one of them takes `mimar install:api` for an API with bearer tokens.

A kit has three options, each asked as a yes or no question, or chosen with its flag: teams (`--teams`), two-factor authentication (`--two-factor`) and social login (`--social`). Without a terminal, a kit comes without them unless a flag asks. A kit's main branch is the application with every option; its `create-mimar.json` lists each option's own files, and the lines an option adds to shared files are marked (`// @teams` … `// @end`). The installer removes the options not chosen, then the markers and the manifest.

## What it does

1. Asks for the folder, the starter kit, its options and the database, unless the flags give them.
2. Downloads the archive of the starter kit's latest GitHub release and unpacks it into the new folder, which must not exist or must be empty, then removes the options not chosen.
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
| `--starter <name>`          | `none` (the base application, the default), `react`, `vue` or `svelte`                                     |
| `--teams`                   | With a kit: teams, with a personal team for each user, members and invitations                             |
| `--two-factor`              | With a kit: two-factor authentication with an authenticator app                                            |
| `--social`                  | With a kit: social login with GitHub, Google, Microsoft and the other providers Mimar has built in         |
| `--no-install`              | Leave the dependencies uninstalled, and so the migrations unrun                                            |
| `--migrate`, `--no-migrate` | Run the migrations, or not, whatever the database                                                          |
| `--no-git`                  | Make no Git repository                                                                                     |
| `--no-interaction`          | Ask nothing: every question takes its default. Without a terminal nothing is asked either.                 |
| `--dev`                     | Start from the starter kit's main branch instead of its latest release                                     |
| `--from <file>`             | A starter archive on this machine, as `git archive --prefix=mimar/ --output starter.tar.gz HEAD` writes it |
| `--mimar <spec>`            | The `mimarjs` dependency to install: a version, or a packed framework (`mimarjs-0.0.1.tgz`)                |

Flags follow the folder: `npx create-mimar@latest my-app --db pgsql`. With `npm create` they go after `--`: `npm create mimar@latest my-app -- --db pgsql`.

The installer is versioned on its own, apart from the `mimarjs` package: it only copies the starter kit, and the application then depends on the version of `mimarjs` that the starter kit names. Once an application exists, its own `mimar` command does the rest.

## Developing

```bash
pnpm install
pnpm check
pnpm test
pnpm build
node bin/create-mimar.js my-app --from ../starter.tar.gz --mimar ../mimarjs-0.0.0.tgz
```

CI makes an application with each package manager on Linux, macOS and Windows from the base application's and the framework's main branches, and one from the React kit's on each system, then checks, tests and builds it.

## License

MIT. See [LICENSE](LICENSE).
