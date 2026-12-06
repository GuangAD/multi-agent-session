# 随包主题色值来源

九套主题与 `home/mods/soloport-settings/theme-cards.js` 的 `THEME_WHITELIST` 逐字一致;默认 `github-dark`。
JSON 不支持注释,且 herdr 的 `ThemeFile` 带 `#[serde(deny_unknown_fields)]`
(`.reference/herdr-app-0.1.17/src/settings.rs`),多写 `"//source"` 键会让主题解析失败,故来源统一记在这里。

| 主题文件 | 色值来源 |
|---|---|
| `graphite.json` | herdr 出厂 `Palette` 常量 `GRAPHITE`:`.reference/herdr-app-0.1.17/src/settings.rs`(`cursor` 为 `None`,按 herdr 解析规则取 `foreground`) |
| `ink.json` | 同上 `INK` 常量 |
| `moss.json` | 同上 `MOSS` 常量 |
| `atom-one-dark.json` | herdr 随包文件 `.reference/herdr-app-0.1.17/defaults/themes/atom-one-dark.json`,逐字照抄 |
| `github-dark.json` | GitHub 官方 [primer/github-vscode-theme](https://github.com/primer/github-vscode-theme) 的 `themes/github-dark-default.json` 与 `terminal/github-dark-default.json`;本地快照 `.reference/orca-1.4.265/resources/plugins/launch/stablyai.orca-github-vscode-theme/`。`background/foreground/selection/cursor` 取 spec.md「主题文件」示例值 |
| `github-dark-hc.json` | 同上 `themes/github-dark-high-contrast.json` 与 `terminal/github-dark-high-contrast.json`(含 `selectionBackground`/`cursor`) |
| `paper.json` | herdr 出厂 `Palette` 常量 `PAPER`(`.reference/herdr-app-0.1.17/src/settings.rs`) |
| `vscode-light.json` | 终端色取 [one-dark/vscode-one-dark-theme](https://github.com/one-dark/vscode-one-dark-theme) 的 One Light(仓库内已移植于 `src/shared/themes/catalog.ts`);面板色取 [VS Code Light+](https://github.com/microsoft/vscode/tree/main/extensions/theme-defaults/themes) 的规范化 token(`docs/plans/2026-11-24-theme-style-settings/theme-selection-tokens.json`) |
| `github-light.json` | GitHub 官方 [primer/github-vscode-theme](https://github.com/primer/github-vscode-theme) 的 `themes/github-light-default.json` 与 `terminal/github-light-default.json`;本地快照同上目录 |

`colors` 是 herdr 的主题覆盖键,按 spec「主题文件」形状把界面 token 映射到 `chrome/surface/accent/border/muted/hover` 等键。
`github-dark` / `github-dark-hc` 的 `accent` 用 `#0078d4`、`github-light` / `vscode-light` 用 `#000000`,
沿用用户已定的主色覆盖(`src/shared/themes/app-themes.ts` 顶部说明),不是上游 token 原值。
