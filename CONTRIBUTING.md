# Contributing to house-hunt

Thanks for helping. Bug reports, data corrections, new categories and code are all welcome.
By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

## Reporting a problem

- **Wrong or missing place, school rating or zone:** open a "Data problem" issue with
  the address and what you expected. Most data comes from open datasets (see
  [How it works](README.md#how-it-works)), so some fixes belong upstream, for example
  in OpenStreetMap. We'll say so if that's the case.
- **Something broken on the site:** open a "Bug" issue with the address you searched,
  your browser, and a screenshot if you can.
- **Security issue:** don't open an issue. See [SECURITY.md](SECURITY.md).

## Setting up

You need Node.js 22.19 or newer and Python 3. Follow [Run locally](README.md#run-locally) in the
README. The data builds download about 1.5 GB once and need no keys. Google keys
are optional (`.dev.vars.example`).

## Making a change

1. Fork the repo and create a branch from `main`.
2. Keep the change focused: one fix or feature per pull request.
3. Run the tests and make sure they pass:

   ```bash
   npm test
   ```

4. If you change the `/tools/` pages or their data, rebuild them (the tests fail
   if the committed pages are out of date):

   ```bash
   npm run build:pages
   ```

5. If you change a category rule, add a real example to `tests/categories.test.js`.
6. Open a pull request and fill in the template.

## How changes are merged

- `main` is protected: every change goes through a pull request, and the **CI / test**
  check must pass before merging.
- Every push to `main` deploys to [househunt.pro](https://househunt.pro), so a merged
  change is live within minutes.
- The maintainer reviews pull requests and merges them. Expect a reply within a week.

## Ground rules for the data

- Use only sources whose licence allows reuse, and add them to the source table in the
  README. Don't scrape sites that forbid it.
- The site has to stay free to run: no paid APIs in the default path, and stay within
  Cloudflare's free-plan limits (see [Free-plan limits](README.md#free-plan-limits)).
- Don't commit API keys, `.dev.vars`, `keys.json` or built files under `public/data/`
  (they're git-ignored).

## Licence

By contributing you agree that your contributions are licensed under the
[MIT License](LICENSE).
