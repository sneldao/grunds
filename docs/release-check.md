# Cafe rush and week memory: release candidate

Student counter orders now arrive together at 14:00 without increasing scheduled quantities. Practice keeps its own quieter rhythm. A slow bar can finish a drink over several minutes, and the leased machine can use a second head in a rush. Prices, wages and verdict thresholds are unchanged.

The morning brief shows the actual hire rates. A promised day off is locked, and Ruth's guest starts without fictional visits. Dawn saves retain the stand look, supplier choices, staffing progress and daily history for the final receipt. Old local saves can continue; missing history cannot be reconstructed.

## Before publishing

1. Use a clean checkout of the approved commit. Verify the GitHub suite on that exact SHA (typecheck and full serial tests). Do not run a second balance sweep alongside the suite.
2. Stage with `node tools/stage-site.mjs --out <new-empty-directory-outside-checkout>` and serve that directory at the site root. Check `release.json` against `git rev-parse --short HEAD`; reject a dirty version. Run `npm run smoke:site -- <preview-origin>`.
3. With no live backend, check a first visit on desktop and phone, the practice receipt, week hire and a reload at the next dawn. Check `?prompt=green%20tea%20garden&district=polyfork&lite=1` for a local stand. Use `?demo=1&seed=7&speed=1200&lite=1`, click Step Inside, then leave the keyboard alone. Expect the day-five verdict, not a guaranteed win. Provider refusal and fallback tests use fake responses, not paid generation.
4. Confirm the Vercel team, `grunds-proxy` project, custom domain and assigned production deployment. A Vercel 404 is a release blocker, not permission to deploy. Keep static assets on Vercel and only the configured API prefixes on Convex. `upload:site` publishes a redirect, not the game.
5. Obtain explicit approval before publishing or changing an alias. After an approved release, run `npm run smoke:site` and check the public `release.json` against the approved commit. If either fails, stop and request approval before restoring a previous deployment.
