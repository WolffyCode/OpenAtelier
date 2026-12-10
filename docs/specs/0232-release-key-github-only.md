# 0232 发版钥匙只放 GitHub：不做备份，不要备用

> **状态：** 已完成
> **分支：** `feat/release-key-github-only`

## 背景

0229 做的是「现用 + 备用」两套钥匙，私钥放加密磁盘映像，备份三份、每半年演练、出了事让备用接班。维护者 2026-12-10 定：**不做备份，丢了就是丢了**，钥匙只放 GitHub。代价维护者已经清楚并接受：钥匙一旦丢了或泄露，已装的软件就认不出新版，用户只能手动重装、授权全部重给。

所以只为备份和换钥匙存在的东西都去掉：备用证书、备用清单钥匙、加密映像、备份、演练、`release:check-keys`、`release:rotate-keys`、按现用 / 备用分的目录。换来的是一条命令生成、直接写进 GitHub，本机不留私钥。

## 用户场景

1. 维护者第一次发版前，在 GitHub 上建好只许 `beta` 用的 `publish` 环境，在仓库里跑 `pnpm release:create-keys`：一张证书、一把清单钥匙直接写进 `publish` 环境的三个机密，公开的部分写成 `scripts/release/signing.json`，提交。本机没有任何私钥文件。
2. 维护者手误又跑了一次：已经有 `signing.json`，命令直接拒绝，GitHub 上的机密不动。
3. 钥匙出事了：删掉 `signing.json` 重新生成，发一版，更新说明里告诉大家要手动重装。

## 验收标准

- [x] `pnpm release:create-keys` 生成一张自签名代码签名证书（RSA 3072、20 年、只能签代码）和一把 Ed25519；私钥只在内存里，经标准输入交给 openssl 打 p12（口令经环境变量）、经标准输入交给 `gh secret set` 写进 `publish` 环境的 `OA_MAC_SIGNING_P12`（base64）、`OA_MAC_SIGNING_P12_PASSWORD`、`OA_INDEX_SIGNING_KEY`；三个都写进去以后才写 `signing.json` 并打印。
- [x] 已经有 `signing.json` 就拒绝，什么都不交给 GitHub；写机密中途失败时不写 `signing.json`。
- [x] `signing.json` 是 `{ format: 1, certificateSha1, indexPublicKey }`；格式号不认识、少了哪一项都读不了。
- [x] 应用认的身份是「包名 + 这一张证书」（显式 DR 只有一张证书）；别的证书签的核不过。
- [x] 总清单的签名文件是 `{ format: 1, signature }`，不带钥匙编号；软件只认 `signing.json` 里那一把公钥。
- [x] `release:check-keys`、`release:rotate-keys` 和它们的代码、加密映像、备份、演练、换钥匙的说明都删掉；`docs/releasing.md` 写清钥匙放哪、怎么生成、丢了会怎样。

## 设计

- **私钥不落盘**：RSA 私钥和 Ed25519 私钥都用 Node 在内存里生成。openssl 生成证书、打 p12 时私钥经标准输入（`-key /dev/stdin`、`-inkey /dev/stdin`）给它，p12 口令经环境变量（`-passout env:…`，不上命令行），p12 从标准输出拿回内存；写进 GitHub 时值经标准输入交给 `gh secret set`。落到系统临时目录里的只有 openssl 的配置和公开的证书（打 p12 时 `-in` 要一个证书文件），用完删掉。
- **为什么已经有 `signing.json` 就拒绝**：换一套钥匙等于换了一个应用，已装的软件都认不出新版；这种事要有意去做（先删掉它），不能因为多敲一次命令就发生。
- **为什么签名文件不要钥匙编号**：钥匙编号是为了在几把钥匙里挑一把、认出作废的那把；只有一把以后就没用了。以后插件包的签名文件照同一种格式。
- **给 0184、0225 的接口变化**：`readSignedIndex` 的 `trustedKeys` 换成单个 `publicKey`，`indexKeyIdOf` 删掉；`signIndex(indexBytes, privateKeyPem)` 不变；`RELEASE_REPOSITORY` 放进 `@openatelier/protocol`，生成钥匙的命令、流水线、软件都用它。
- **考虑过没选**：①私钥先写进一个临时文件再交给 `gh`：系统盘上删掉的文件还可能恢复出来，没必要；②留着 `check-keys` 核 GitHub 上的机密：GitHub 的机密只能写不能读，核不了。

## 验收记录

| 验收标准                           | 怎么验的                                                                                                                                                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 生成、写进 GitHub、写 signing.json | `scripts/release/signing-keys.test.ts`：p12 用给的口令打得开、证书指纹就是 signing.json 的、能签代码、20 年、私钥配对；清单私钥签的用 signing.json 的公钥核得过；每次生成的都不一样；三个机密都交出去了才写 signing.json |
| 已经有就拒绝、失败不写             | 同上「已经有 signing.json 就拒绝，什么都不交给 GitHub」「写机密失败：signing.json 不写」                                                                                                                                 |
| signing.json 格式                  | 同上「读回来跟写进去的一样」「没有这个文件时告诉你先生成钥匙」「格式号不认识 / 少了清单公钥：读不了」                                                                                                                    |
| 只认一张证书                       | `scripts/release/sign-app.test.ts`「正式证书签的：严格校验过，签名里认的身份就是包名 + 这张证书」「别的证书签的核不过」                                                                                                  |
| 签名文件不带钥匙编号               | `packages/host-core/src/updates/release-signing.test.ts`「签名文件只有格式号和签名」等                                                                                                                                   |
| 删干净                             | 代码核对：仓库里搜不到 `check-keys`、`rotate-keys`、加密映像、备用                                                                                                                                                       |
