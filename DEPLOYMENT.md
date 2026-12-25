# Deployment

The app is published for free with GitHub Pages, from a second repository, so this one can stay private.

```
this repository (private, source)  --push to main-->  GitHub Actions  --built site only-->  deployment repository (public)  -->  GitHub Pages
```

The deployment repository receives exactly seven files and nothing else: `index.html`, `sw.js`, `manifest.json`,
`icon-192.png`, `icon-512.png`, `data.json` and `.nojekyll`. No source, tests, source maps or configuration. The list
lives in `build.mjs` (`STATIC`) and a test fails if anything else ends up in the site.

Everything in those files is public. That includes `data.json`, the history offered on first run. The app has no
server, API keys or environment variables, so there is nothing secret to leak into the bundle; keep it that way,
because minified JavaScript is still readable by anyone.

## Settings

In **this** repository (Settings > Secrets and variables > Actions):

| Kind | Name | Value |
| --- | --- | --- |
| Secret | `DEPLOY_TOKEN` | A fine-grained personal access token. Repository access: **only** the deployment repository. Permissions: **Contents: Read and write** (Metadata: Read is added automatically). Nothing else. |
| Variable | `DEPLOY_REPO` | `owner/name` of the public deployment repository. |
| Variable | `PAGES_URL` | Optional. Only with a custom domain; otherwise the address is worked out from `DEPLOY_REPO`. |

In the **deployment** repository: Settings > Pages > Source **Deploy from a branch**, branch **main**, folder **/ (root)**.
The site is then at `https://<owner>.github.io/<name>/`, always over HTTPS.

The token expires on the date you chose when creating it. When it does, deployments fail at the publish step; create
a new one and replace the secret.

## How a deployment runs

Every push to `main` (or Actions > Deploy > Run workflow) runs `.github/workflows/deploy.yml`:

1. `npm ci`, `npm test`, then `npm run build:site`, which writes the site to `dist/`.
2. The contents of `dist/` replace the contents of the deployment repository's `main` branch, as one commit named
   after the build.
3. The job waits until the public address serves that build, and fails if it does not within five minutes.

A green run means the new version is live. Phones pick it up in the background and offer to reload.

## Updating the app

Change `src/`, run `npm run build` and `npm test`, commit, and push to `main`. Never edit the deployment repository
by hand; the next deployment overwrites it.

## The address matters

A copy on a phone's Home Screen is tied to the address it was added from, and so is everything logged in it. If the
address changes, the old copy stops updating and a newly added one starts empty. Before any change of address, save
a backup in the app (Settings), then restore it in the new copy.

## When a deployment fails

| Failing step | Cause | Fix |
| --- | --- | --- |
| Check the configuration | `DEPLOY_REPO` or `DEPLOY_TOKEN` is missing | Add them as above. |
| `npm test` | A test fails, often "index.html is out of date" | Run `npm run build`, commit the result. |
| Publish: could not clone or push | The token expired, covers the wrong repository, or lacks Contents write | Create a new token and replace the secret. |
| Wait for GitHub Pages | Pages is not enabled on the deployment repository, or is slow | Check Settings > Pages there and its "pages build and deployment" run, then re-run the job. |

To try the site locally exactly as it is published: `npm run build:site`, then serve `dist/` with any static server.
