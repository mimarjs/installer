# create-mimar

## 0.0.1-alpha.3

### Patch Changes

- 1ff7b39: A starter kit's options: teams (`--teams`), two-factor authentication (`--two-factor`) and social login (`--social`), each asked as a yes or no question after the kit, and left out without a terminal unless a flag asks. The installer keeps the chosen options and removes the others' files and marked lines.
- df23aa8: The installer asks which starter kit to use, as `laravel new` does. None, the default, is the base application from `mimarjs/mimar`: Inertia and React with the Welcome and Error pages, and no authentication. React comes from `mimarjs/react-starter-kit`, with sign-in, registration, email verification, password reset, a dashboard and settings. `--starter none` or `--starter react` answers the question; without a terminal, or with `--no-interaction`, the answer is `none`. Older installers fetch `mimarjs/mimar` for `react`, which is now the base application, so use this version or later.
- a91bb45: Two more starter kits: Vue and Svelte. `--starter vue` and `--starter svelte`, or the answers Vue and Svelte to "Which starter kit?", make the same application as `--starter react`, sign-in, registration, email verification, password reset, a dashboard and settings, with its pages in Vue or Svelte, from `mimarjs/vue-starter-kit` and `mimarjs/svelte-starter-kit`.

## 0.0.1-alpha.2

### Patch Changes

- fa8fb3d: An application made with pnpm, Yarn or Bun gets a Dockerfile that installs with that package manager: its lockfile, its install and build commands, and the package manager itself pinned to the version that made the application. Yarn's own folder is kept out of the image. A Dockerfile that is not the starter's is left as it is, with a note.

## 0.0.1-alpha.1

### Patch Changes

- 80441d3: The installer: `npm create mimar@latest my-app` (or `pnpm create`, `yarn create`, `bun create`) downloads the starter's latest release from GitHub, writes `.env` with the application's name, a new `APP_KEY` and the chosen database (SQLite, PostgreSQL, MySQL or MariaDB), installs the dependencies with the package manager that ran it, runs the migrations, makes a Git repository with a first commit, and says what to run next. `--no-interaction` and the other flags make it run unattended.
