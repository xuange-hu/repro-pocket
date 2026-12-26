# ReproPocket 中文快速入门

ReproPocket 在本机生成可审阅的 Bug 复现材料。它记录你提供的复现命令、环境摘要、指定文件和可选日志。命令只会被记录，不会执行。

## 环境

- Node.js 22.20 或更新版本
- Git 可选，仅用于收集提交和分支信息
- 无运行时第三方依赖

## 安装并测试

```sh
git clone https://github.com/xuange-hu/repro-pocket.git
cd repro-pocket
npm test
```

## 生成 ZIP 复现包

从目标代码仓库运行命令。下面示例假设 ReproPocket checkout 是目标仓库的相邻目录。请按实际位置替换该路径。目标路径必须位于仓库外，并且尚不存在。

```sh
node ../repro-pocket/src/cli.js capture \
  --root . \
  --out ../repro-issue-42.zip \
  --command "npm test -- auth" \
  --log test-output.txt \
  --include src/auth.ts \
  --include package.json
```

将 `--out` 的扩展名设为 `.zip` 会生成可分享的 ZIP。其他扩展名会创建目录。日志会保留仓库内的相对路径，因此同名日志不会互相覆盖。`--preview` 可以只显示 manifest 和脱敏计数，不写入文件。

## 隐私限制

工具只处理你明确指定的普通文件，不读取环境变量，不联网，也不会自动收集整个仓库。单文件最多 1 MB，合计文本最多 5 MB。常见密钥格式的扫描只是启发式检查，可能漏掉密钥，也可能脱敏示例文本。分享前请检查生成内容。

## 贡献

请先阅读 [CONTRIBUTING.md](../CONTRIBUTING.md)。
