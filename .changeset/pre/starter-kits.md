---
"create-mimar": patch
---

The installer asks which starter kit to use, as `laravel new` does. None, the default, is the base application from `mimarjs/mimar`: Inertia and React with the Welcome and Error pages, and no authentication. React comes from `mimarjs/react-starter-kit`, with sign-in, registration, email verification, password reset, a dashboard and settings. `--starter none` or `--starter react` answers the question; without a terminal, or with `--no-interaction`, the answer is `none`. Older installers fetch `mimarjs/mimar` for `react`, which is now the base application, so use this version or later.
