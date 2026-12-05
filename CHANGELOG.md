# create-mimar

## 0.0.1-alpha.1

### Patch Changes

- 80441d3: The installer: `npm create mimar@latest my-app` (or `pnpm create`, `yarn create`, `bun create`) downloads the starter's latest release from GitHub, writes `.env` with the application's name, a new `APP_KEY` and the chosen database (SQLite, PostgreSQL, MySQL or MariaDB), installs the dependencies with the package manager that ran it, runs the migrations, makes a Git repository with a first commit, and says what to run next. `--no-interaction` and the other flags make it run unattended.
