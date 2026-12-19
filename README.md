# 美债收益率曲线推演看板

复刻自 `yield-curve-dashboard-psi.vercel.app` 的公开页面结构与口径，做成可本地运行 + 在线发布的版本。

## 结构

```
index.html          页面骨架与样式（暗色、卡片式）
app.js              渲染逻辑：KPI / 五阶段判定 / 传导阶梯 / 六张图 / 明细表
vendor/chart.umd.min.js   Chart.js 4.4.1（本地化，离线可开）
data/data.json      前端唯一数据入口（由 scripts/fetch.py 生成）
scripts/fetch.py    数据抓取：美国财政部曲线 CSV + FRED（官方 API 优先）+ Yahoo(MOVE)
```

## 数据源

| 用途 | 来源 |
|---|---|
| 各期限美债收益率、10Y-2Y / 30Y-10Y | 美国财政部每日票面收益率曲线 CSV（曲线点与利差由 `fetch.py` 逐日构造，口径统一） |
| 信用 OAS（IG/BBB/BB/B/CCC/HY）、期限溢价、资产负债表、政策利率、美元、NFCI、VIX | FRED 官方 API（`api.stlouisfed.org`，需 key）；无 key 时回退 `fredgraph.csv` |
| MOVE（债市 VIX） | Yahoo Finance chart API（`^MOVE`） |

- FRED 取数优先走官方 API（`api.stlouisfed.org`），key 从 `~/.workbuddy/fred_api_key.txt` 或环境变量 `FRED_API_KEY` 读取；无 key 时回退 `fredgraph.csv`。key 刻意不放进项目目录 —— 项目会被整体发布上线，避免 key 随之上传。
- `fred.stlouisfed.org/fredgraph.csv` 会对本机出口 IP 挂起或返回 Access Denied（端点级封锁，浏览器同样被拒），API 域不受影响。
- FRED 对并发敏感（批量会触发 `schannel` 断连 / 超时），`fetch.py` 默认**串行**抓取（`--sleep` 设间隔），带序列级缓存 `data/raw/series/*.csv`。
- 容错：refresh 失败自动回退缓存并在 `data.json` 记入 `stale`，页面顶部逐条标注「数据滞后」；连续 3 条失败则提前终止剩余序列，避免逐条耗时重试。
- Yahoo 对沙箱 curl 返回 403，MOVE 改由浏览器取得 JSON 后落盘 `data/raw/move_yahoo.json`；`fetch_move()` 优先读该文件，抓取失败同样回退缓存。
- 单位换算：FRED 的 WALCL / WRESBAL / WTREGEN 原始为百万美元，抓取后除以 1000 换算为十亿美元（与原站一致）。
- 不引用 MacroMicro 口径：信用利差一律用 ICE BofA **OAS**，剔除内嵌期权与期限错配。

## 使用

```bash
python scripts/fetch.py          # 生成 data/data.json（默认读缓存，--refresh 强制重抓）
python scripts/fetch.py --refresh --sleep 1   # 每日更新用：强制重抓，序列间隔 1s
python -m http.server 8080       # 本地预览 http://localhost:8080
```

## 在线版

**主链接（GitHub Pages，7×24 云端自动更新）**
<https://raistlin1314-byte.github.io/us-yield-curve-dashboard/>

源码仓库：<https://github.com/raistlin1314-byte/us-yield-curve-dashboard>

旧链接（WorkBuddy 应用发布，已不再每日更新，保留备用）：
<https://us-yield-curve-dashboard.app.workbuddy.host/?sharecode=CSIHYYDWPG>

## 定时更新（GitHub Actions）

- 仓库 `.github/workflows/daily-update.yml`，每天 **UTC 01:07（北京 09:07）** 触发，也支持手动 dispatch。
- 流程：`fetch.py --refresh --sleep 1` → 打印校验摘要 → 有变化才 commit + push `data/data.json`。
- push 到 `main` 后 GitHub Pages 自动重建（legacy 分支部署，`.nojekyll` 已禁用 Jekyll）。
- FRED key 存于仓库 Secret `FRED_API_KEY`，不入库；本地则在 `~/.workbuddy/fred_api_key.txt`。
- 云端（GitHub 出口）可直连 Yahoo，MOVE 也能拿到当日值；本机不行（Yahoo 403），本机刷新会标 stale 并回退到仓库快照。
- 备用：本机 WorkBuddy 自动化「每日更新与同步线上」已暂停，避免两个线上版本各自更新。

## 口径与边界

- **阶段阈值为本看板自设规则，非付鹏原话。** 页面是其所提推演的监控工具，不构成投资建议。
- 阶梯差（BB-BBB / B-BB / CCC-B / CCC-BB / HY-IG）由 OAS 逐日相减自算；其 5/20 期变化 = 两条 OAS 各自变化的差，而非对差分序列再取差分（两者在等间隔下等价，实现上直接用原序列更稳）。
- 任一序列抓取失败会在页面顶部逐条标注，不静默填充、不用旧值冒充新值。
- MOVE 为快照值：原站 2026-12-15 显示 92.15，本复刻版独立抓取为 93.16（Yahoo 快照时间不同），差约 1 点，不影响阶段判定。Yahoo 对自动化通道 403，MOVE 依赖人工用浏览器刷新的快照文件 `data/raw/move_yahoo.json`，可能滞后数日。
- 原站整站有 Basic Auth 保护，本复刻版无此限制；如对外分享请注意数据来源标注。
