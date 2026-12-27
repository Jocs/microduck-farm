# macOS 发布指南

在 [GitHub Releases](https://github.com/Jocs/microduck-farm/releases) 选择一个版本，展开 **Assets**。目前支持 Apple 芯片的 Mac，应用设置的最低系统版本为 macOS 12。三个包里的 `MicroDuck Farm.app` 完全相同，任选一个即可。

| 格式 | 适用场景 | 安装方法 |
| --- | --- | --- |
| **DMG** | 推荐用 Finder 安装 | 打开磁盘映像，将应用拖到旁边的 Applications，完成后推出磁盘 |
| ZIP | 下载后直接解压 | 在 Finder 中双击解压，将应用移到“应用程序” |
| TAR.GZ | 命令行解压 | 在下载目录执行 `tar -xzf MicroDuck-Farm-0.1.0-macos-arm64.tar.gz`，按实际版本替换文件名 |

**应用采用临时签名（ad hoc），未经 Apple 公证。** macOS 可能会阻止首次打开，更新后也可能再次询问钥匙串访问权限。请核对下载来源，遵循[系统安全提示](https://support.apple.com/zh-cn/102445)。第三方许可声明随应用内置，也可单独下载 `THIRD-PARTY-NOTICES.txt`。

## 校验下载

把安装包和同一版本的 `SHA256SUMS` 保存到同一目录。在该目录中运行下列命令，按实际下载的文件修改第一行。结果应为文件名和 `OK`。

```sh
file=MicroDuck-Farm-0.1.0-macos-arm64.dmg
awk -v file="$file" '$2 == file' SHA256SUMS | shasum -a 256 -c -
```

下载了全部三个包和声明文件时，可以直接执行 `shasum -a 256 -c SHA256SUMS`。校验失败时请停止安装，确认版本和文件名后重新下载。

## 维护者发布流程

[Release macOS](../.github/workflows/release-macos.yml) 在新推送正式版本标签 `vX.Y.Z` 时自动发布。普通分支、PR、预发布标签和移动已有标签都不会自动发布。该流程只发布 Mac 客户端，不部署网站或操作硬件。

### 1. 准备版本

1. 使 `package.json`、`src-tauri/tauri.conf.json` 和 `src-tauri/Cargo.toml` 中的应用版本一致，例如 `0.1.0`。版本变更后运行 `cargo metadata --manifest-path src-tauri/Cargo.toml --format-version 1 > /dev/null`，检查并提交对应的 `src-tauri/Cargo.lock` 变更。内嵌 Bridge 使用独立版本号。
2. 复核[分发声明](LICENSES.md)和[硬件验证范围](HARDWARE.md)，确认准备打标签的提交已通过常规 CI。发布工作流会重新运行前端检查和 TypeScript、Go、Rust 单元测试。
3. 在仓库根目录运行 `python3 scripts/macos-release.py v0.1.0 --check` 检查标签和四处版本号。此命令不会创建标签。

### 2. 本地试打包

在 Apple 芯片的 Mac 上安装 Xcode、Python 3.11+ 和[项目工具链](../.github/actions/farm-tools/action.yml)。以下操作只在本地构建，始终使用临时签名，保留 `artifacts/macos/` 里的开发版。

```sh
tag=v0.1.0
source scripts/tools.sh
pnpm install --frozen-lockfile
cargo fetch --locked --manifest-path src-tauri/Cargo.toml --target aarch64-apple-darwin
pnpm run build:mac --release "$tag"
(cd "artifacts/release/$tag" && shasum -a 256 -c SHA256SUMS)
```

构建脚本检查应用标识、版本、ARM64 架构和临时签名，解压 ZIP、TAR.GZ 并只读挂载 DMG，分别验签、比对应用内容，再生成四个文件的 SHA-256 清单。

### 3. 推送标签

确认当前提交已推送，且包含发布工作流和版本变更。**推送新标签会自动发布正式版**，无需手动创建 Release。

```sh
tag=v0.1.0
git tag -a "$tag" -m "MicroDuck Farm $tag"
git push origin "refs/tags/$tag"
```

在 [Actions](https://github.com/Jocs/microduck-farm/actions/workflows/release-macos.yml) 查看进度。构建任务只有读取权限。发布任务使用 GitHub 自动提供的 `GITHUB_TOKEN` 和 `contents: write` 权限，复核附件摘要及标签指向，再创建 Release 并自动生成变更说明。无需个人访问令牌或 Apple 证书。

### 失败与重试

- 临时网络或 runner 故障可在原运行页选择 **Re-run failed jobs**。中间产物保留 7 天，过期后请重跑全部任务。
- 如果只需修复工作流，修复合入 `main` 后可运行 `gh workflow run release-macos.yml --ref main -f tag=v0.1.0` 重试尚未发布的标签。此操作使用 `main` 上的工作流，检出原标签的代码，重新执行所有发布检查。通过后会立即发布，无需移动标签。
- 版本不匹配或代码需要修复时，提交修复并使用新的版本号和标签。不要强推或复用已经发布的标签。
- 若上传中断，先检查 Releases 中是否已有草稿或已发布版本。核实并清理未完成的草稿后再重试。流程不会覆盖已有发布。已发布版本需要纠正时，请发布新的补丁版本。
