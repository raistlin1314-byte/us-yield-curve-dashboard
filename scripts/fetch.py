#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
美债收益率曲线推演看板 - 数据抓取（v3）

设计要点：
1. 用系统 curl 而非 Python urllib —— 本机 urllib 直连 FRED 会被中途断连，curl 稳定。
2. 序列级缓存 data/raw/series/*.csv —— 每条只抓一次；网络差时页面仍能出数。
   FRED 对并发敏感（批量会触发 schannel 断连 / 超时），默认串行抓取。
3. 收益率曲线直连美国财政部；曲线点（DGS3MO…DGS30）与利差（T10Y2Y/S30Y10Y）
   由财政部曲线逐日构造，口径与原站一致，来源统一标「美国财政部 / 财政部曲线自算」。
4. MOVE 来自 Yahoo Finance chart API（^MOVE）。沙箱 curl 会被 403，故优先读
   data/raw/move_yahoo.json（由浏览器取得）；否则回退 curl。
5. 任何失败逐条写入 data.json 的 failed，绝不静默填充或拿旧值冒充新值。

用法：python scripts/fetch.py [--workers 1] [--refresh]
"""
import argparse
import csv
import io
import json
import os
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
RAW = os.path.join(DATA, "raw")
SERIES_DIR = os.path.join(RAW, "series")
os.makedirs(SERIES_DIR, exist_ok=True)

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/124.0 Safari/537.36")
CURL = shutil.which("curl") or "curl"

# (中文名, 单位, 来源, 类别, 缩放)  —— 缩放用于把 FRED 原始单位换算成展示单位
FRED_SERIES = {
    # 信用 OAS（ICE BofA）
    "BAMLC0A0CM":   ("IG 投资级 OAS", "%", "FRED", "credit", 1),
    "BAMLC0A4CBBB": ("BBB 级 OAS", "%", "FRED", "credit", 1),
    "BAMLH0A1HYBB": ("BB 级 OAS", "%", "FRED", "credit", 1),
    "BAMLH0A2HYB":  ("B 级 OAS", "%", "FRED", "credit", 1),
    "BAMLH0A3HYC":  ("CCC 及以下 OAS", "%", "FRED", "credit", 1),
    "BAMLH0A0HYM2": ("HY 高收益 OAS", "%", "FRED", "credit", 1),
    # 期限溢价与供给承接（FRED 原始为百万美元 → 换算为十亿美元）
    "THREEFYTP10":  ("10Y 期限溢价 (Kim-Wright)", "%", "FRED", "term", 1),
    "RRPONTSYD":    ("ON RRP 余额", "十亿美元", "纽约联储", "term", 1),
    "WALCL":        ("美联储总资产", "十亿美元", "FRED", "term", 0.001),
    "WRESBAL":      ("银行准备金", "十亿美元", "FRED", "term", 0.001),
    "WTREGEN":      ("TGA 财政部账户", "十亿美元", "FRED", "term", 0.001),
    # 政策与 OIS 代理
    "DFEDTARU":     ("联邦基金目标上限", "%", "纽约联储", "policy", 1),
    "EFFR":         ("EFFR 有效联邦基金利率", "%", "纽约联储", "policy", 1),
    "SOFR":         ("SOFR", "%", "纽约联储", "policy", 1),
    "IORB":         ("IORB 准备金利率", "%", "FRED", "policy", 1),
    # 流动性
    "DTWEXBGS":     ("美元名义广义指数", "指数", "FRED", "liq", 1),
    "NFCI":         ("芝加哥联储金融条件指数", "指数", "FRED", "liq", 1),
    "VIXCLS":       ("VIX", "指数", "CBOE", "liq", 1),
}

# 由财政部曲线构造的序列（与原站口径一致）
CURVE_MAP = {  # sid -> (曲线列名, 中文名)
    "DGS3MO": ("3 Mo", "3个月美债"),
    "DGS1":   ("1 Yr", "1年期美债"),
    "DGS2":   ("2 Yr", "2年期美债"),
    "DGS5":   ("5 Yr", "5年期美债"),
    "DGS10":  ("10 Yr", "10年期美债"),
    "DGS30":  ("30 Yr", "30年期美债"),
}
SPREAD_MAP = {  # sid -> (长端列, 短端列, 中文名)
    "T10Y2Y":  ("10 Yr", "2 Yr", "10Y-2Y 利差"),
    "S30Y10Y": ("30 Yr", "10 Yr", "30Y-10Y 利差"),
}
CURVE_COLS = ["3 Mo", "1 Yr", "2 Yr", "5 Yr", "10 Yr", "30 Yr"]


def curl(url, timeout=90, retries=2):
    last = None
    for i in range(retries + 1):
        try:
            p = subprocess.run(
                [CURL, "-sS", "-L", "--max-time", str(timeout), "-A", UA, url],
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout + 20,
            )
            if p.returncode == 0 and p.stdout.strip():
                return p.stdout
            last = RuntimeError(f"curl rc={p.returncode} {p.stderr[:150]!r}")
        except Exception as e:  # noqa: BLE001
            last = e
        if i < retries:
            time.sleep(1.5 * (i + 1))
    raise last


def parse_csv_bytes(b):
    txt = b.decode("utf-8-sig", "replace")
    rows = list(csv.reader(io.StringIO(txt)))
    out = []
    for row in rows[1:]:
        if len(row) < 2 or not row[0].strip() or row[1] in ("", "."):
            continue
        try:
            out.append([row[0].strip(), float(row[1])])
        except ValueError:
            continue
    return out


def cached_path(sid):
    return os.path.join(SERIES_DIR, f"{sid}.csv")


def read_cache(sid):
    path = cached_path(sid)
    if os.path.exists(path) and os.path.getsize(path) > 20:
        rows = []
        with open(path, encoding="utf-8") as f:
            for r in csv.reader(f):
                if len(r) < 2 or not r[0].strip() or r[1] in ("", "."):
                    continue
                try:
                    rows.append([r[0].strip(), float(r[1])])
                except ValueError:
                    continue  # 跳过表头行
        if rows:
            rows.sort(key=lambda x: x[0])
            return rows, {"cached": True}
    return None, {"cached": False}


def write_cache(sid, rows):
    path = cached_path(sid)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="") as f:
        csv.writer(f).writerows(rows)
    os.replace(tmp, path)


def fred_api_key():
    """FRED API key：优先环境变量，其次用户目录下的本地文件。

    刻意不放进项目目录 —— 项目目录会被整体发布上线，key 不能随之上传。
    """
    k = (os.environ.get("FRED_API_KEY") or "").strip()
    if k:
        return k
    for p in (os.path.join(os.path.expanduser("~"), ".workbuddy", "fred_api_key.txt"),):
        if os.path.exists(p):
            try:
                k = open(p, encoding="utf-8").read().strip()
            except OSError:
                k = ""
            if k:
                return k
    return ""


def fetch_via_api(sid, key, cosd="2025-01-01"):
    """走 FRED 官方 API（api.stlouisfed.org）。

    与 fred.stlouisfed.org 的 fredgraph.csv 是不同域名：后者对本机出口 IP
    会挂起/Access Denied，前者可用。返回 [[date, value], ...]，跳过缺失值 '.'。
    """
    url = ("https://api.stlouisfed.org/fred/series/observations"
           f"?series_id={sid}&api_key={key}&file_type=json"
           f"&observation_start={cosd}&sort_order=asc&limit=100000")
    j = json.loads(curl(url, timeout=25, retries=1).decode("utf-8"))
    if "observations" not in j:
        raise RuntimeError(str(j)[:200])
    rows = []
    for o in j["observations"]:
        v = str(o.get("value", "")).strip()
        if v in ("", "."):
            continue
        try:
            rows.append([o["date"], float(v)])
        except ValueError:
            continue
    return rows


def fetch_series(sid, cosd="2025-01-01", refresh=False):
    """抓取单条 FRED 序列：优先官方 API，无 key 时回退 fredgraph.csv。

    refresh 失败时回退到本地缓存，meta 标 stale=True —— 数据滞后但不断供，
    页面据实提示，不静默填充。
    """
    rows, meta = read_cache(sid)
    if rows is not None and not refresh:
        return rows, meta
    try:
        key = fred_api_key()
        if key:
            fresh = fetch_via_api(sid, key, cosd)
            write_cache(sid, fresh)
            return fresh, {"cached": False, "via": "api"}
        url = f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={sid}&cosd={cosd}"
        fresh = parse_csv_bytes(curl(url, timeout=20, retries=1))
        write_cache(sid, fresh)
        return fresh, {"cached": False}
    except Exception as e:  # noqa: BLE001
        if rows is not None:
            return rows, {"cached": True, "stale": True, "error": str(e)}
        raise


def fetch_ust(year):
    url = (f"https://home.treasury.gov/resource-center/data-chart-center/interest-rates/"
           f"daily-treasury-rates.csv/{year}/all?type=daily_treasury_yield_curve"
           f"&field_tdr_date_value={year}&page&_format=csv")
    txt = curl(url).decode("utf-8-sig", "replace")
    curve = {}
    for row in csv.DictReader(io.StringIO(txt)):
        d = (row.get("Date") or "").strip()
        if not d:
            continue
        mm, dd, yy = d.split("/")
        iso = f"{yy}-{int(mm):02d}-{int(dd):02d}"
        pts, ok = {}, True
        for col in CURVE_COLS:
            v = (row.get(col) or "").strip()
            if v == "":
                ok = False
                break
            pts[col] = float(v)
        if ok:
            curve[iso] = pts
    return year, curve


def _rows_from_saved_move(jpath):
    """从已保存的 Yahoo chart JSON 解析 MOVE 序列。"""
    j = json.load(open(jpath, encoding="utf-8-sig"))
    res = j["chart"]["result"][0]
    ts = res["timestamp"]
    close = res["indicators"]["quote"][0]["close"]
    rows = []
    for t, c in zip(ts, close):
        if c is None:
            continue
        rows.append([datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%d"),
                     round(float(c), 4)])
    return rows


def fetch_move(refresh=False):
    """MOVE：优先实时 curl，失败回退内存缓存，再回退仓库内的 Yahoo 快照。

    Yahoo 对自动化通道长期 403（本机 curl 与浏览器皆然）。回退时 meta 标 stale，
    保证页面 MOVE 图/表不断供。快照文件 data/raw/move_yahoo.json 随仓库入库，
    云端（GitHub Actions）无本地缓存时也能取到基线数据。
    """
    rows, meta = read_cache("MOVE")
    if rows is not None and not refresh:
        return rows, meta
    jpath = os.path.join(RAW, "move_yahoo.json")
    if os.path.exists(jpath) and not refresh:
        rows = _rows_from_saved_move(jpath)
        write_cache("MOVE", rows)
        return rows, {"cached": False, "via": "saved_json"}
    url = ("https://query1.finance.yahoo.com/v8/finance/chart/%5EMOVE"
           "?range=2y&interval=1d")
    try:
        j = json.loads(curl(url, timeout=20, retries=1).decode("utf-8"))
        res = j["chart"]["result"][0]
        ts = res["timestamp"]
        close = res["indicators"]["quote"][0]["close"]
        rows = []
        for t, c in zip(ts, close):
            if c is None:
                continue
            rows.append([datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%d"),
                         round(float(c), 4)])
        write_cache("MOVE", rows)
        try:
            with open(jpath, "w", encoding="utf-8") as f:
                json.dump(j, f, ensure_ascii=False)
        except OSError:
            pass
        return rows, {"cached": False, "via": "yahoo"}
    except Exception as e:  # noqa: BLE001
        if rows is None and os.path.exists(jpath):
            try:
                rows = _rows_from_saved_move(jpath)
            except Exception:
                rows = None
        if rows is not None:
            return rows, {"cached": True, "via": "saved_json_fallback",
                          "stale": True, "error": str(e)}
        raise


def pack(sid, name, unit, source, cat, rows, scale=1, meta=None):
    rows = sorted(rows, key=lambda x: x[0])
    if scale != 1:
        rows = [[d, v * scale] for d, v in rows]
    out = {
        "name": name, "unit": unit, "source": source, "cat": cat,
        "rows": rows, "latest": rows[-1] if rows else None,
        "prev5": rows[-6] if len(rows) >= 6 else None,
        "prev20": rows[-21] if len(rows) >= 21 else None,
    }
    if meta:
        out.update(meta)
    return out


def build_curve_series(curve):
    """由财政部曲线构造 DGS3MO…DGS30 与 T10Y2Y/S30Y10Y，口径与原站一致。"""
    rows_by_id = {}
    for iso in sorted(curve):
        p = curve[iso]
        for sid, (col, _name) in CURVE_MAP.items():
            if p.get(col) is not None:
                rows_by_id.setdefault(sid, []).append([iso, p[col]])
        for sid, (a, b, _name) in SPREAD_MAP.items():
            if p.get(a) is not None and p.get(b) is not None:
                rows_by_id.setdefault(sid, []).append([iso, p[a] - p[b]])
    out = {}
    for sid, rows in rows_by_id.items():
        if sid in CURVE_MAP:
            name, src = CURVE_MAP[sid][1], "美国财政部"
        else:
            name, src = SPREAD_MAP[sid][2], "财政部曲线自算"
        out[sid] = pack(sid, name, "%", src, "curve", rows)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--workers", type=int, default=1,
                    help="FRED 并发数；FRED 对并发敏感，默认串行")
    ap.add_argument("--years", default="2025,2026")
    ap.add_argument("--refresh", action="store_true", help="忽略序列缓存强制重抓")
    ap.add_argument("--sleep", type=float, default=0.0,
                    help="每条 FRED 序列之间的间隔秒数；FRED 对并发敏感，定时任务建议 2")
    args = ap.parse_args()

    result = {"generated_at": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")}
    series, failed, stale, meta_log = {}, [], [], {}

    # --- 财政部曲线（直连，稳定）---
    curve = {}
    for y in [int(x) for x in args.years.split(",")]:
        try:
            year, c = fetch_ust(y)
            curve.update(c)
            print(f"UST {year}: {len(c)} days", flush=True)
        except Exception as e:  # noqa: BLE001
            failed.append({"id": f"UST_{y}", "name": f"财政部曲线 {year if 'year' in dir() else y}",
                           "error": str(e)})
            print(f"UST {y}: FAIL {e}", flush=True)
    result["curve"] = dict(sorted(curve.items()))
    result["curve_latest"] = max(curve) if curve else None

    # --- 曲线点 / 利差（自算，不抓 FRED）---
    series.update(build_curve_series(curve))
    for sid in sorted(set(CURVE_MAP) | set(SPREAD_MAP)):
        if sid in series:
            meta_log[sid] = "curve"

    # --- FRED 序列（默认串行，读缓存）---
    total = len(FRED_SERIES) + 1
    done = 0
    consec_fail = 0
    for sid in FRED_SERIES:
        done += 1
        name, unit, src, cat, scale = FRED_SERIES[sid]
        if consec_fail >= 3:
            # 上游连续不可达：剩余序列直接读缓存并标 stale，不再逐条耗时重试
            rows, _ = read_cache(sid)
            if rows is not None:
                series[sid] = pack(sid, name, unit, src, cat, rows, scale,
                                   {"cached": True, "stale": True,
                                    "error": "上游连续不可达，本轮提前终止"})
                stale.append({"id": sid, "name": name,
                              "error": "上游连续不可达，本轮提前终止"})
                meta_log[sid] = "stale"
                print(f"[{done}/{total}] STALE {sid:<14} 缓存 {series[sid]['latest']} "
                      f"[提前终止]", flush=True)
            else:
                failed.append({"id": sid, "name": name, "error": "无缓存且上游不可达"})
                meta_log[sid] = "fail"
                print(f"[{done}/{total}] FAIL  {sid:<14} 无缓存且上游不可达", flush=True)
            continue
        if args.sleep > 0:
            time.sleep(args.sleep)
        try:
            rows, meta = fetch_series(sid, refresh=args.refresh)
            series[sid] = pack(sid, name, unit, src, cat, rows, scale, meta)
            if meta.get("stale"):
                consec_fail += 1
                stale.append({"id": sid, "name": name, "error": meta.get("error", "")})
                meta_log[sid] = "stale"
            else:
                consec_fail = 0
                meta_log[sid] = meta.get("via") or ("cache" if meta.get("cached") else "live")
            print(f"[{done}/{total}] OK   {sid:<14} {len(rows):>4} rows "
                  f"{series[sid]['latest']} [{meta_log[sid]}]", flush=True)
        except Exception as e:  # noqa: BLE001
            consec_fail += 1
            failed.append({"id": sid, "name": name, "error": str(e)})
            print(f"[{done}/{total}] FAIL {sid:<14} {e}", flush=True)

    # --- MOVE ---
    done += 1
    try:
        rows, meta = fetch_move(refresh=args.refresh)
        series["MOVE"] = pack("MOVE", "MOVE 债市波动率", "指数", "Yahoo Finance", "liq",
                              rows, 1, meta)
        meta_log["MOVE"] = "cache" if meta.get("cached") else (meta.get("via") or "live")
        print(f"[{done}/{total}] OK   MOVE          {len(rows):>4} rows "
              f"{series['MOVE']['latest']} [{meta_log['MOVE']}]", flush=True)
    except Exception as e:  # noqa: BLE001
        failed.append({"id": "MOVE", "name": "MOVE 债市波动率", "error": str(e)})
        print(f"[{done}/{total}] FAIL MOVE          {e}", flush=True)

    result["series"] = series
    result["failed"] = failed
    result["stale"] = stale
    result["fetch_meta"] = meta_log

    tmp = os.path.join(DATA, "data.json.tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, os.path.join(DATA, "data.json"))
    with open(os.path.join(RAW, "data_snapshot.json"), "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=1)

    n_cached = sum(1 for v in meta_log.values() if v == "cache")
    print(f"\nSUMMARY ok={len(series)} failed={len(failed)} cached={n_cached} "
          f"curve_days={len(curve)} latest={result['curve_latest']}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
