# Changelog

## [3.3.4](https://github.com/firestartr-pro/firestartr/compare/v3.3.3...v3.3.4) (2026-12-30)


### Bug Fixes

* issue with expired key ([#429](https://github.com/firestartr-pro/firestartr/issues/429)) ([9c53f58](https://github.com/firestartr-pro/firestartr/commit/9c53f5883935ac812929b9c6ae0850cfa7df19db))
* use claims/orgsettings as the single OrgSettingsClaim folder ([#431](https://github.com/firestartr-pro/firestartr/issues/431)) ([430df1b](https://github.com/firestartr-pro/firestartr/commit/430df1be415525d1265467624918c3a658ca0132))

## [3.3.3](https://github.com/firestartr-pro/firestartr/compare/v3.3.2...v3.3.3) (2026-12-24)


### Bug Fixes

* **docker:** bump OpenTofu from 1.10 to 1.13 in the AWS image ([#416](https://github.com/firestartr-pro/firestartr/issues/416)) ([70ae3ac](https://github.com/firestartr-pro/firestartr/commit/70ae3aca574894681890627b01db388956c069b8))
* **e2e:** keep org commit sign-off disabled after org-settings test ([#352](https://github.com/firestartr-pro/firestartr/issues/352)) ([64f6caf](https://github.com/firestartr-pro/firestartr/commit/64f6cafe842aed0b07f494dfa86a3cfdf7d71c3c))
* **fs-forge-cli:** resolve a ref pin's args schema from its published release ([#361](https://github.com/firestartr-pro/firestartr/issues/361)) ([59464c3](https://github.com/firestartr-pro/firestartr/commit/59464c396043b312fa431fac9916ec49c57f618f))

## [3.3.2](https://github.com/firestartr-pro/firestartr/compare/v3.3.1...v3.3.2) (2026-12-15)


### Bug Fixes

* gh_provisioner - pin github-team and github-membership v0.2.1 ([ae3b34e](https://github.com/firestartr-pro/firestartr/commit/ae3b34e3867090d91ab1ac3015bb5c6df9ccc5d8))
* **gh_provisioner:** pin github-team and github-membership v0.2.1 ([ae3b34e](https://github.com/firestartr-pro/firestartr/commit/ae3b34e3867090d91ab1ac3015bb5c6df9ccc5d8))

## [3.3.1](https://github.com/firestartr-pro/firestartr/compare/v3.3.0...v3.3.1) (2026-12-15)


### Bug Fixes

* **operator:** route every Kubernetes API call through the request limiter ([#357](https://github.com/firestartr-pro/firestartr/issues/357)) ([c67ada1](https://github.com/firestartr-pro/firestartr/commit/c67ada1c4a27a3544f4a504575fb8518433985b9))
* **operator:** send Lease times as MicroTime so the leader can renew ([#351](https://github.com/firestartr-pro/firestartr/issues/351)) ([9b89a27](https://github.com/firestartr-pro/firestartr/commit/9b89a27584c01564f7f72ceea5f6bf4f99f6b5b7)), closes [#350](https://github.com/firestartr-pro/firestartr/issues/350)

## [3.3.0](https://github.com/firestartr-pro/firestartr/compare/v3.2.0...v3.3.0) (2026-12-07)


### Features

* **cdk8s_renderer:** escape literal ${{ and {{ in SecretsClaim templates ([#320](https://github.com/firestartr-pro/firestartr/issues/320)) ([d4a3638](https://github.com/firestartr-pro/firestartr/commit/d4a3638163f5a6f0be05b91ba422b908a3352062))
* **cdk8s_renderer:** let other claims reference templated SecretsClaim keys ([#318](https://github.com/firestartr-pro/firestartr/issues/318)) ([8b01410](https://github.com/firestartr-pro/firestartr/commit/8b0141001d0136609e770b6aad948cc1d32339ec))
* **cdk8s_renderer:** support externalSecrets.templates in SecretsClaim ([#305](https://github.com/firestartr-pro/firestartr/issues/305)) ([1c457e2](https://github.com/firestartr-pro/firestartr/commit/1c457e298e1dcdd9901eedd2cc01c6732e86c625))
* **cdk8s_renderer:** support remoteRef.property in SecretsClaim external secrets ([#284](https://github.com/firestartr-pro/firestartr/issues/284)) ([99af40e](https://github.com/firestartr-pro/firestartr/commit/99af40e69a17a522c45130e5e8d0907cbf0aa4c8))
* **fs-forge-cli:** support OrgRulesetClaim and pin claims schemas to 3.2.0 ([#283](https://github.com/firestartr-pro/firestartr/issues/283)) ([6a6a71e](https://github.com/firestartr-pro/firestartr/commit/6a6a71e9da002509f476a9aef7955f33f81b6ddb))


### Bug Fixes

* **gh_provisioner:** complete the synth check run for every entity kind ([#341](https://github.com/firestartr-pro/firestartr/issues/341)) ([7772874](https://github.com/firestartr-pro/firestartr/commit/7772874d698b9171ec927a1b519898d82e20b938))

## [3.2.0](https://github.com/firestartr-pro/firestartr/compare/v3.1.1...v3.2.0) (2026-11-26)


### Features

* **`cdk8s_renderer`:** add .firestartrignore logic ([#172](https://github.com/firestartr-pro/firestartr/issues/172)) ([e3c6529](https://github.com/firestartr-pro/firestartr/commit/e3c6529dba3735adec1ef6b62480ac2650a60add))
* accept secretsclaim refs in organization action variables ([#214](https://github.com/firestartr-pro/firestartr/issues/214)) ([#234](https://github.com/firestartr-pro/firestartr/issues/234)) ([d440eea](https://github.com/firestartr-pro/firestartr/commit/d440eeabb10ab5359a17278c56c7a7cbc45bf475))
* add lacking org-secrets impl ([#193](https://github.com/firestartr-pro/firestartr/issues/193)) ([1271b17](https://github.com/firestartr-pro/firestartr/commit/1271b177e2d19c2a7e47c9de151979038ada1483))
* add plan mode for the operator ([#157](https://github.com/firestartr-pro/firestartr/issues/157)) ([a05ae02](https://github.com/firestartr-pro/firestartr/commit/a05ae0204ff5730401b81d2919def9367d34f0de))
* **cdk8s_renderer:** add build-images schema to actions view ([#256](https://github.com/firestartr-pro/firestartr/issues/256)) ([#258](https://github.com/firestartr-pro/firestartr/issues/258)) ([24fb469](https://github.com/firestartr-pro/firestartr/commit/24fb469119ca57ed3b7b28027b25f265b40d750a))
* **cdk8s_renderer:** add state_apps_env schema to dot-firestartr ([#254](https://github.com/firestartr-pro/firestartr/issues/254)) ([8ccbfbb](https://github.com/firestartr-pro/firestartr/commit/8ccbfbb80cef2cb8b132a9cfcfe0f03cf23a3f22))
* **e2e:** register FirestartrGithubOrgRuleset in status and e2e taxonomy ([#240](https://github.com/firestartr-pro/firestartr/issues/240)) ([34f69c9](https://github.com/firestartr-pro/firestartr/commit/34f69c9dc3a61bee6c45bea37711a5a735971b01))
* **fs-forge-cli:** consume the claims schemas from the published package ([#216](https://github.com/firestartr-pro/firestartr/issues/216)) ([068df4e](https://github.com/firestartr-pro/firestartr/commit/068df4e6cb2d212cae063c266359f5e6b5672415))
* **gh_provisioner:** pin github-org-secrets-section v0.2.0 and adopt repository bindings ([#209](https://github.com/firestartr-pro/firestartr/issues/209)) ([05ef82b](https://github.com/firestartr-pro/firestartr/commit/05ef82bca6be6c8f0ff376bef826b54fdaf7bd61))
* initial schema unification ([#204](https://github.com/firestartr-pro/firestartr/issues/204)) ([0a4e7a2](https://github.com/firestartr-pro/firestartr/commit/0a4e7a2f58761ea49b49057a8848638282729d07))
* **operator:** make source/version optional on FirestartrProviderConfig ([#211](https://github.com/firestartr-pro/firestartr/issues/211)) ([4b922bf](https://github.com/firestartr-pro/firestartr/commit/4b922bf171880c041c644794bf0e9c5abe590cb3))
* **operator:** start the diagnostic flight recorder at operator startup ([#124](https://github.com/firestartr-pro/firestartr/issues/124)) ([b50469c](https://github.com/firestartr-pro/firestartr/commit/b50469c6214f635046f69bfc381bef893078c88a))
* **provisioner:** provision FirestartrGithubOrgRuleset with gh_provisioner ([#239](https://github.com/firestartr-pro/firestartr/issues/239)) ([fedf662](https://github.com/firestartr-pro/firestartr/commit/fedf662ef97523cb98096ed02005b2b5f8f00637))
* publish core docs, CRDs and claims schema with docs_publisher ([#236](https://github.com/firestartr-pro/firestartr/issues/236)) ([97444d6](https://github.com/firestartr-pro/firestartr/commit/97444d6b3d2f7be270007693334e064bed1df378))
* **renderer:** add OrgRulesetClaim and FirestartrGithubOrgRuleset CR ([#237](https://github.com/firestartr-pro/firestartr/issues/237)) ([c915655](https://github.com/firestartr-pro/firestartr/commit/c915655ae0ac7df2840b9cd105886d721c3d955b))


### Bug Fixes

* **cdk8s_renderer:** omit empty vars from rendered repository CRs ([#184](https://github.com/firestartr-pro/firestartr/issues/184)) ([c88c3ec](https://github.com/firestartr-pro/firestartr/commit/c88c3ecccd8556324657e07377fa5117ecbccb0f))
* groups pagination issue ([#178](https://github.com/firestartr-pro/firestartr/issues/178)) ([3e9eca0](https://github.com/firestartr-pro/firestartr/commit/3e9eca0c622e97c6444c3a2323754d11f8e9690b))
* **handle-dependabot-pr:** multiple skill improvements ([#189](https://github.com/firestartr-pro/firestartr/issues/189)) ([4c2e764](https://github.com/firestartr-pro/firestartr/commit/4c2e764a5c65196b094a0c86589cb9495657e769))
* missing .gitconfig file when refreshing GitHub App token ([#180](https://github.com/firestartr-pro/firestartr/issues/180)) ([c2911cd](https://github.com/firestartr-pro/firestartr/commit/c2911cdfb66abe1002cf1a809cb33ade8750dba1))
* **operator:** inject self-outputs when planning GitHub resources ([#128](https://github.com/firestartr-pro/firestartr/issues/128)) ([2751e79](https://github.com/firestartr-pro/firestartr/commit/2751e799cfadda988a6cc06fea04ffe4760c4d92))
* unprocessed CRs being treated as SYNC operations ([#179](https://github.com/firestartr-pro/firestartr/issues/179)) ([f2b093c](https://github.com/firestartr-pro/firestartr/commit/f2b093c72271b53fba481245a06d2f545cdacb36))

## [3.1.1](https://github.com/firestartr-pro/firestartr/compare/v3.1.0...v3.1.1) (2026-10-23)


### Bug Fixes

* **`cdk8s_renderer`:** validate a claim's explicit `tfStateKey` ([#127](https://github.com/firestartr-pro/firestartr/issues/127)) ([d59ce44](https://github.com/firestartr-pro/firestartr/commit/d59ce44d6273fb3279b150713e54d10fe004195e))
* **deps-dev:** bump eslint from 10.12.0 to 10.13.0 ([#117](https://github.com/firestartr-pro/firestartr/issues/117)) ([4ceff78](https://github.com/firestartr-pro/firestartr/commit/4ceff78cb889f3ff7400359fc460f704ab68fe77))
* **deps-dev:** bump prettier from 3.8.3 to 3.9.10 ([#100](https://github.com/firestartr-pro/firestartr/issues/100)) ([2553aa6](https://github.com/firestartr-pro/firestartr/commit/2553aa6013039390dcaf81a5db1a8e90a5f8b72d))
* removed Octokit stale dependency ([#129](https://github.com/firestartr-pro/firestartr/issues/129)) ([4711bbf](https://github.com/firestartr-pro/firestartr/commit/4711bbf25637cb2b4c1de17b9668bc709b9f2771))
* set proper registry for firestartr docker image in deploy scripts([#142](https://github.com/firestartr-pro/firestartr/issues/142)) ([6ae6e82](https://github.com/firestartr-pro/firestartr/commit/6ae6e82108b652b1c907c44f7f32a808d7fdddee))

## [3.1.0](https://github.com/firestartr-pro/firestartr/compare/v3.0.2...v3.1.0) (2026-10-22)


### Features

* **operator:** fail closed on an absent dependency. A missing dependency CR, a missing `<kind>/<name>-outputs` secret or a missing key inside it now throws one structured error at the resolution seam, naming the referring CR, its namespace, the missing dependency and the secret that was looked up. Provisioners are never launched with an incomplete dependency map, and a run can no longer die mid-flight with an unclear `TypeError`. Own-outputs secrets stay tolerant, so a first apply is unaffected ([#125](https://github.com/firestartr-pro/firestartr/issues/125)) ([#126](https://github.com/firestartr-pro/firestartr/pull/126)) ([3eb6b12](https://github.com/firestartr-pro/firestartr/commit/3eb6b12e11e34f4fa768d8a942073e85cf4dec07))
* **gh_provisioner:** required refs and output keys now report `requireRef` / `requireOutput` errors naming the entity and the reference, instead of dereferencing `null` ([3eb6b12](https://github.com/firestartr-pro/firestartr/commit/3eb6b12e11e34f4fa768d8a942073e85cf4dec07))
* **terraform_provisioner:** `resolveRef` names the missing reference instead of throwing a bare `KEY NOT FOUND` ([3eb6b12](https://github.com/firestartr-pro/firestartr/commit/3eb6b12e11e34f4fa768d8a942073e85cf4dec07))
* **cdk8s_renderer:** add benchmark tools ([#89](https://github.com/firestartr-pro/firestartr/issues/89)) ([a58c977](https://github.com/firestartr-pro/firestartr/commit/a58c977a988d0ac2505a591734e4536b5fdc168e))


### Bug Fixes

* **gh_provisioner:** scope dependency maps per execution. The map is now bound to the entity through `getEntity(cr, deps)` instead of living in module state, so concurrent operator slots sharing one Node process can no longer resolve team, membership and variable refs against another run's map — a fail-open path that could silently drop GitHub access on a successful apply ([#121](https://github.com/firestartr-pro/firestartr/issues/121)) ([2f65edc](https://github.com/firestartr-pro/firestartr/commit/2f65edc872d2db043fb4f139d0b3b9fff208d0e4))
* **operator:** test the `!ref` guard before reading `ref.secret` in `tfworkspaces/process-operation.ts` ([3eb6b12](https://github.com/firestartr-pro/firestartr/commit/3eb6b12e11e34f4fa768d8a942073e85cf4dec07))
* remove `FirestartrTerraformWorkspacePlan` ([#57](https://github.com/firestartr-pro/firestartr/issues/57)) ([64fa2c0](https://github.com/firestartr-pro/firestartr/commit/64fa2c0e2667387d327daca9afbc62bfb48940a9))
* **features_renderer:** restore `bin/validate.js` ([#44](https://github.com/firestartr-pro/firestartr/issues/44)) ([80eb86f](https://github.com/firestartr-pro/firestartr/commit/80eb86f8a879cdebea75cfb47fc11022fbc602a2))
* **e2e:** prepare the verification workflow once per repository ([032c7a4](https://github.com/firestartr-pro/firestartr/commit/032c7a4c0df99fbdd3a34a30c1dd8e4b411ff17d))
* **e2e:** clone render artifacts in the claims snapshot ([5ac292b](https://github.com/firestartr-pro/firestartr/commit/5ac292b89be2e8dc0b78f989fa503c2d9ffc8196))
* **e2e:** add the group parent so fixtures without one can be patched ([cf06db4](https://github.com/firestartr-pro/firestartr/commit/cf06db47d7a812de31748cd46565d4fd45da9805))


### Performance Improvements

* **cdk8s_renderer:** reduce rendering load time ([#88](https://github.com/firestartr-pro/firestartr/issues/88)) ([fbd4b02](https://github.com/firestartr-pro/firestartr/commit/fbd4b027055c134ece1a85411ce059ffd4e6ec1a))


### Dependencies

* bump cdk8s from 2.70.108 to 2.70.111 ([#90](https://github.com/firestartr-pro/firestartr/issues/90)) ([40ea085](https://github.com/firestartr-pro/firestartr/commit/40ea0857c0039ad6470ab0c0a367ab0af32061cf))
* bump cdk8s-cli from 2.207.63 to 2.207.67 ([#81](https://github.com/firestartr-pro/firestartr/issues/81), [#91](https://github.com/firestartr-pro/firestartr/issues/91)) ([5f7f01f](https://github.com/firestartr-pro/firestartr/commit/5f7f01f92654304226a445350f2156aa481433ed))
* bump express from 4.22.1 to 5.3.0 ([#23](https://github.com/firestartr-pro/firestartr/issues/23), [#76](https://github.com/firestartr-pro/firestartr/issues/76)) ([b5f8a92](https://github.com/firestartr-pro/firestartr/commit/b5f8a924bd6adba9dba55b76412b782de1171865))
* bump dotenv from 18.0.5 to 18.0.8 ([#74](https://github.com/firestartr-pro/firestartr/issues/74), [#96](https://github.com/firestartr-pro/firestartr/issues/96)) ([237c633](https://github.com/firestartr-pro/firestartr/commit/237c6338f4da695236a240c17cfcb11f61e55994))
* bump handlebars from 4.7.9 to 4.7.10 ([#70](https://github.com/firestartr-pro/firestartr/issues/70)) ([c504e1b](https://github.com/firestartr-pro/firestartr/commit/c504e1b3a7c6f9adbf86ecff234d77ce30b0b66a))
* bump proxy-addr from 2.0.7 to 2.0.8 ([#62](https://github.com/firestartr-pro/firestartr/issues/62)) ([7d8128e](https://github.com/firestartr-pro/firestartr/commit/7d8128e45b71f36ce0a1feff785f8acf81de0806))
* bump @opentelemetry/exporter-prometheus ([#75](https://github.com/firestartr-pro/firestartr/issues/75)) ([0e5be52](https://github.com/firestartr-pro/firestartr/commit/0e5be52be58b525968683abdb1ef03618f0cd06a))
* bump @opentelemetry/sdk-metrics from 2.11.0 to 2.12.0 ([#79](https://github.com/firestartr-pro/firestartr/issues/79)) ([cf76b73](https://github.com/firestartr-pro/firestartr/commit/cf76b7361c90a06da9378633b6b03a252ffc8a59))
* bump @types/lodash from 4.17.25 to 4.17.26 ([#73](https://github.com/firestartr-pro/firestartr/issues/73)) ([974a986](https://github.com/firestartr-pro/firestartr/commit/974a9865a678af3635adfd9499fb8e1260d5c8de))
* bump eslint-plugin-prettier from 5.5.6 to 5.5.7 ([#95](https://github.com/firestartr-pro/firestartr/issues/95)) ([229a655](https://github.com/firestartr-pro/firestartr/commit/229a6554222366f2820b86d130dcb83d1326e69e))
* bump ts-jest from 29.4.14 to 29.4.15 ([#97](https://github.com/firestartr-pro/firestartr/issues/97)) ([b8fb125](https://github.com/firestartr-pro/firestartr/commit/b8fb1251b37fe815a62237a64ee3a48728b1aa4b))

## [3.0.2](https://github.com/firestartr-pro/firestartr/compare/v3.0.1...v3.0.2) (2026-10-02)


### Bug Fixes

* **cdk8s_renderer:** add repository metadata to generated claims_schemas package ([#39](https://github.com/firestartr-pro/firestartr/issues/39)) ([1a9736c](https://github.com/firestartr-pro/firestartr/commit/1a9736c25695b8d634b0bd7848c076ff6ed7fabc))

## [3.0.1](https://github.com/firestartr-pro/firestartr/compare/v3.0.0...v3.0.1) (2026-10-02)


### Bug Fixes

* sync package json files config to public ([#34](https://github.com/firestartr-pro/firestartr/issues/34)) ([c4479db](https://github.com/firestartr-pro/firestartr/commit/c4479db87a56e4e815478465239616a1210fadc0))

## [3.0.0](https://github.com/firestartr-pro/firestartr/compare/v2.11.1...v3.0.0) (2026-10-02)


### ⚠ BREAKING CHANGES

* new OSS version ([#9](https://github.com/firestartr-pro/firestartr/issues/9))

### Features

* new OSS version ([#9](https://github.com/firestartr-pro/firestartr/issues/9)) ([61a50f9](https://github.com/firestartr-pro/firestartr/commit/61a50f981458e28aa5d4acfc9a009dbe67ddcbe1))
