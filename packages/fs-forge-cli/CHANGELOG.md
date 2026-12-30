# Changelog

## [3.4.0](https://github.com/firestartr-pro/firestartr/compare/fs-forge-cli-v3.3.2...fs-forge-cli-v3.4.0) (2026-12-30)


### Features

* **fs-forge-cli:** validate platform files ([#415](https://github.com/firestartr-pro/firestartr/issues/415)) ([871c0ff](https://github.com/firestartr-pro/firestartr/commit/871c0ff8b4b819c5ede0709b962bccfb27834758))


### Bug Fixes

* use claims/orgsettings as the single OrgSettingsClaim folder ([#431](https://github.com/firestartr-pro/firestartr/issues/431)) ([430df1b](https://github.com/firestartr-pro/firestartr/commit/430df1be415525d1265467624918c3a658ca0132))

## [3.3.2](https://github.com/firestartr-pro/firestartr/compare/fs-forge-cli-v3.3.1...fs-forge-cli-v3.3.2) (2026-12-17)


### Bug Fixes

* **fs-forge-cli:** resolve a ref pin's args schema from its published release ([#361](https://github.com/firestartr-pro/firestartr/issues/361)) ([59464c3](https://github.com/firestartr-pro/firestartr/commit/59464c396043b312fa431fac9916ec49c57f618f))

## [3.3.1](https://github.com/firestartr-pro/firestartr/compare/fs-forge-cli-v3.3.0...fs-forge-cli-v3.3.1) (2026-12-11)


### Bug Fixes

* **fs-forge-cli:** raise the telemetry timeout from 300ms to 1s ([#355](https://github.com/firestartr-pro/firestartr/issues/355)) ([e96c6a0](https://github.com/firestartr-pro/firestartr/commit/e96c6a03ac861d0bda8d603ed8657e0221b3baee))

## [3.3.0](https://github.com/firestartr-pro/firestartr/compare/fs-forge-cli-v3.2.0...fs-forge-cli-v3.3.0) (2026-12-11)


### Features

* **fs-forge-cli:** add apply -f for hand-written claim files ([#314](https://github.com/firestartr-pro/firestartr/issues/314)) ([c53c079](https://github.com/firestartr-pro/firestartr/commit/c53c0791ff59d27e49fe86c8d8d28ca3116d693d))
* **fs-forge-cli:** add hydrate command to dispatch a kind's hydrate workflow ([#310](https://github.com/firestartr-pro/firestartr/issues/310)) ([12f536a](https://github.com/firestartr-pro/firestartr/commit/12f536a0264144093fc0ffbfdf5e76b5ce4c3e6b))
* **fs-forge-cli:** send anonymous run telemetry over OTLP/HTTP ([#342](https://github.com/firestartr-pro/firestartr/issues/342)) ([b1bc4f0](https://github.com/firestartr-pro/firestartr/commit/b1bc4f0065d2d88d5e90dc308f7814e1b07525da))


### Bug Fixes

* **fs-forge-cli:** resolve features edit args from the claim's pinned version ([#345](https://github.com/firestartr-pro/firestartr/issues/345)) ([22b1d2a](https://github.com/firestartr-pro/firestartr/commit/22b1d2afc75f42c775b5dbada0d072ff8ac5486d))
* **fs-forge-cli:** resolve the pinned Feature schema and key its cache by version ([#294](https://github.com/firestartr-pro/firestartr/issues/294)) ([6b3c6d8](https://github.com/firestartr-pro/firestartr/commit/6b3c6d8cea822e84ae2c195e32008eb8d414a47f))

## [3.2.0](https://github.com/firestartr-pro/firestartr/compare/fs-forge-cli-v3.1.0...fs-forge-cli-v3.2.0) (2026-12-04)


### Features

* **fs-forge-cli:** add fs-forge app command group ([#255](https://github.com/firestartr-pro/firestartr/issues/255)) ([366b913](https://github.com/firestartr-pro/firestartr/commit/366b91316bfe91a6acfd3f8414fb6fc8714710fd))

## [3.1.0](https://github.com/firestartr-pro/firestartr/compare/fs-forge-cli-v3.0.0...fs-forge-cli-v3.1.0) (2026-12-04)


### Features

* add lacking org-secrets impl ([#193](https://github.com/firestartr-pro/firestartr/issues/193)) ([1271b17](https://github.com/firestartr-pro/firestartr/commit/1271b177e2d19c2a7e47c9de151979038ada1483))
* **fs-forge-cli:** add --diff, --show-defaults, and --json to create ([#329](https://github.com/firestartr-pro/firestartr/issues/329)) ([ac12933](https://github.com/firestartr-pro/firestartr/commit/ac12933f313102f398db511c7fd366012d2524d6))
* **fs-forge-cli:** consume the claims schemas from the published package ([#216](https://github.com/firestartr-pro/firestartr/issues/216)) ([068df4e](https://github.com/firestartr-pro/firestartr/commit/068df4e6cb2d212cae063c266359f5e6b5672415))
* **fs-forge-cli:** support OrgRulesetClaim and pin claims schemas to 3.2.0 ([#283](https://github.com/firestartr-pro/firestartr/issues/283)) ([6a6a71e](https://github.com/firestartr-pro/firestartr/commit/6a6a71e9da002509f476a9aef7955f33f81b6ddb))


### Bug Fixes

* **fs-forge-cli:** compare claim diff values deeply ([#293](https://github.com/firestartr-pro/firestartr/issues/293)) ([a488793](https://github.com/firestartr-pro/firestartr/commit/a4887930931af2eff95d4e772369f458a685640c))

## [3.0.0](https://github.com/firestartr-pro/firestartr/compare/fs-forge-cli-v2.0.1...fs-forge-cli-v3.0.0) (2026-11-02)


### ⚠ BREAKING CHANGES

* **fs-forge-cli:** wait for wet PR checks by default on every --commit path ([#118](https://github.com/firestartr-pro/firestartr/issues/118))

### Features

* **fs-forge-cli:** add context command and resolve --org from config path match ([#120](https://github.com/firestartr-pro/firestartr/issues/120)) ([ca34c4e](https://github.com/firestartr-pro/firestartr/commit/ca34c4ef207fb04a4c815d91adbd166bda984d5e))
* **fs-forge-cli:** audit-trail issue on --commit (--issue / --create-issue) ([#160](https://github.com/firestartr-pro/firestartr/issues/160)) ([411f056](https://github.com/firestartr-pro/firestartr/commit/411f056eefe73fdb673e40d8de01d2ef1bb141b9))
* **fs-forge-cli:** per-kind capabilities in kinds --json and kinds show ([#155](https://github.com/firestartr-pro/firestartr/issues/155)) ([f24938d](https://github.com/firestartr-pro/firestartr/commit/f24938d54198c30c0f1d0146ff4385d823054557))
* **fs-forge-cli:** wait for wet PR checks by default on every --commit path ([#118](https://github.com/firestartr-pro/firestartr/issues/118)) ([48bb221](https://github.com/firestartr-pro/firestartr/commit/48bb2210a3138d6ea693bcbf121bc423d188a2cd))


### Bug Fixes

* **deps-dev:** bump prettier from 3.8.3 to 3.9.10 ([#100](https://github.com/firestartr-pro/firestartr/issues/100)) ([2553aa6](https://github.com/firestartr-pro/firestartr/commit/2553aa6013039390dcaf81a5db1a8e90a5f8b72d))
* **fs-forge-cli:** fail checks needing action or marked stale ([#170](https://github.com/firestartr-pro/firestartr/issues/170)) ([5de2446](https://github.com/firestartr-pro/firestartr/commit/5de2446088bde060c5719536f19e91be8b2dfbd1))

## [2.0.1](https://github.com/firestartr-pro/firestartr/compare/fs-forge-cli-v2.0.0...fs-forge-cli-v2.0.1) (2026-10-02)


### Bug Fixes

* sync package json files config to public ([#34](https://github.com/firestartr-pro/firestartr/issues/34)) ([c4479db](https://github.com/firestartr-pro/firestartr/commit/c4479db87a56e4e815478465239616a1210fadc0))

## [2.0.0](https://github.com/firestartr-pro/firestartr/compare/fs-forge-cli-v1.0.0...fs-forge-cli-v2.0.0) (2026-10-02)


### ⚠ BREAKING CHANGES

* new OSS version ([#9](https://github.com/firestartr-pro/firestartr/issues/9))

### Features

* new OSS version ([#9](https://github.com/firestartr-pro/firestartr/issues/9)) ([61a50f9](https://github.com/firestartr-pro/firestartr/commit/61a50f981458e28aa5d4acfc9a009dbe67ddcbe1))
