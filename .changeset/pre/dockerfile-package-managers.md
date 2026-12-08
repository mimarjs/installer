---
"create-mimar": patch
---

An application made with pnpm, Yarn or Bun gets a Dockerfile that installs with that package manager: its lockfile, its install and build commands, and the package manager itself pinned to the version that made the application. Yarn's own folder is kept out of the image. A Dockerfile that is not the starter's is left as it is, with a note.
