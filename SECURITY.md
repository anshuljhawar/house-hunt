# Security policy

## Supported versions

Only the live site, [househunt.pro](https://househunt.pro), and the `main` branch it is
deployed from are supported. There are no separate releases.

## Reporting a vulnerability

Please **don't open a public issue**. Report it privately through GitHub:

1. Go to the [Security tab](https://github.com/anshuljhawar/house-hunt/security) of this repo.
2. Click **Report a vulnerability** and describe the problem and how to reproduce it.

You should get a reply within 7 days. We'll keep you updated, fix confirmed issues as
fast as we can, and credit you in the advisory unless you'd rather not be named.

## In scope

- The Cloudflare Worker (`worker/`): sign-in, the account and sync endpoints, rate limits,
  the daily caps, and how it proxies third-party services.
- The front end (`public/`), for example cross-site scripting through addresses or
  place names.
- Leaked keys or secrets in the repo or its history.
- The GitHub Actions workflows (`.github/workflows/`).

## Out of scope

- Problems in third-party services the site calls (Nominatim, OSRM, Photon, Transitous,
  Google). Report those to the service.
- Wrong or out-of-date data. Open a "Data problem" issue instead.
- Denial of service through heavy traffic, and automated scanner reports with no
  demonstrated impact.
