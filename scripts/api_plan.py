# -*- coding: utf-8 -*-
"""计划与目标类 API：常规计划生成/读取/保存/加载/归档删除，目标计划生成与按周课表。"""
from __future__ import annotations

import copy
import json
from datetime import datetime, timedelta

import pace_engine as pce
import plan_engine as pe
import race_engine as racee
import week_store as ws
from web_core import BJ, memo, version_of


def adjust_plan(body):
    """按调整申请重排计划：可用时长/跳过某天/跳过星期/固定活动星期/备注。"""
    cur = pe.get_plan() or {}
    changes = body.get("changes") or []
    note = str(body.get("note") or "")[:500]
    dpw = int(body.get("days_per_week") or cur.get("days_per_week") or 4)
    dpw = max(1, min(7, dpw))
    today_date = datetime.now(BJ).date()
    raw_start = pe._parse_start(body.get("start_date")) if body.get("start_date") else None
    if raw_start is None:
        days0 = cur.get("days") or []
        anchor = None
        if days0 and isinstance(days0[0], dict) and days0[0].get("date"):
            anchor = pe._parse_start(days0[0]["date"])
        raw_start = anchor or today_date
    # 常规计划固定按自然周（周一–周日）排期：任何起点都对齐到该周周一；
    # cutoff 默认为今天（RPE 重排传 start_date=明天 时，今天及以前算已过，从明天起排）
    start_obj, cutoff = pe.generation_window(raw_start, body.get("cutoff"))
    start_date = start_obj.isoformat()
    cutoff_iso = cutoff.isoformat()
    wd_cn = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]

    def _wds(key):
        out = []
        for x in (body.get(key) or []):
            try:
                v = int(x)
                if 0 <= v <= 6 and v not in out:
                    out.append(v)
            except Exception:
                pass
        return sorted(out)

    skip = _wds("skip_weekdays")
    groups = []
    raw_groups = body.get("fixed_activities")
    if isinstance(raw_groups, list):
        for g in raw_groups:
            if not isinstance(g, dict):
                continue
            wds = []
            for x in (g.get("weekdays") or []):
                try:
                    v = int(x)
                    if 0 <= v <= 6 and v not in wds:
                        wds.append(v)
                except Exception:
                    pass
            if not wds:
                continue
            nm = (str(g.get("name") or "固定活动").strip()[:30] or "固定活动")
            short = nm.replace("队伍", "", 1).replace("（", "，", 1).replace("）", "")
            groups.append({"group": str(g.get("group") or "custom"),
                           "name": nm, "short": short,
                           "weekdays": sorted(wds)})
    else:
        # 单行「队训」勾选：周末(周六/周日)=外训，其余=内训，名称自动标注
        fixed = _wds("fixed_weekdays")
        inner = [w for w in fixed if w < 5]
        outer = [w for w in fixed if w >= 5]
        if inner:
            groups.append({"group": "inner", "name": "队伍内训（跑步能力/室内核心）", "short": "内训，跑步能力/室内核心", "weekdays": inner})
        if outer:
            groups.append({"group": "outer", "name": "队伍外训（定向越野）", "short": "外训，定向越野", "weekdays": outer})
    seen = set()
    for g in groups:
        for wd in g["weekdays"]:
            if wd in seen:
                raise RuntimeError("同一星期被多个固定活动占用：" + wd_cn[wd])
            seen.add(wd)
    both = set(skip) & seen
    if both:
        raise RuntimeError("同一星期不能既跳过又安排固定活动：" + "、".join(wd_cn[x] for x in sorted(both)))
    # 只有休息日/比赛日从训练池里扣除；队训不占训练次数、也不占用日期，
    # 即除休息日外的其余日期（含队训日）都可安排训练。
    race_dates = racee.dates_in(start_obj, 7)
    blocked_days = 0
    past_blocked = 0
    for i in range(7):
        dd = start_obj + timedelta(days=i)
        if dd < cutoff:
            blocked_days += 1
            past_blocked += 1
        elif dd.weekday() in set(skip) or dd.isoformat() in race_dates:
            blocked_days += 1
    if 7 - blocked_days < dpw:
        parts = []
        if past_blocked:
            parts.append(f"已过日期 {past_blocked} 天")
        if blocked_days - past_blocked:
            parts.append(f"休息日/比赛日 {blocked_days - past_blocked} 天")
        raise RuntimeError(
            f"本周可训练 {dpw} 天，但{'、'.join(parts)}占用了 {blocked_days} 天，剩余 {7 - blocked_days} 天不足，请调整")
    bits = []
    if skip:
        bits.append("【跳过星期（硬约束）】" + "、".join(wd_cn[x] for x in skip) +
                    "：这些日期必须休息（session=null, strength=[]），不安排任何训练。")
    for g in groups:
        short = g.get("short") or g["name"].replace("队伍", "", 1).replace("（", "，", 1).replace("）", "")
        bits.append(f"【队训标注 · {g['name']}】" + "、".join(wd_cn[x] for x in g["weekdays"]) +
                    "：这些日期照常排训练（session 正常填写、计入本周 N 天训练次数），仅需在 focus 或 rationale 里标注当天有队训"
                    f"。标注格式统一为「周X有队训（{short}）」，不要括号套括号、不要重复队伍二字。"
                    "队训不占额外训练次数、也不锁定日期——除去休息日外，本周 N 天训练就排在这其余日期里（含队训日）。")
    if note:
        bits.append("【学员备注】" + note)
    extra = "\n".join(bits)
    # 重新生成（自然周周一–周日 + cutoff；不再自动写历史备份）
    plan = pe.generate_plan(dpw, start_date=start_date, extra_context=extra, cutoff=cutoff_iso)
    # 逐日可用时长/跳过（对生成结果生效）
    for ch in changes:
        day = ch.get("date")
        for d in plan.get("days", []):
            if d.get("date") != day:
                continue
            if d.get("race") or d.get("past"):
                continue  # 比赛日由比赛规则锁定；已过日期不参与改动
            if "available_min" in ch and isinstance(d.get("session"), dict):
                k = d.get("race_countdown")
                try:
                    k = int(k) if k is not None else None
                except Exception:
                    k = None
                if k is not None and k <= 2:
                    pass  # 赛前 1–2 天保持减量后的短轻松跑，不被可用时长改回长课
                else:
                    avail = max(0, int(ch["available_min"]))
                    d["session"]["total_min"] = avail
                    segs = d["session"].get("segments", [])
                    if segs and segs[0].get("phase") == "warmup":
                        segs[0]["min"] = min(5, avail)
                    if segs and segs[-1].get("phase") == "cooldown":
                        segs[-1]["min"] = 3 if avail > 8 else 0
                    main = [s for s in segs if s.get("phase") == "main"]
                    if main:
                        main[0]["min"] = max(1, avail - sum(float(s.get("min") or 0) for s in segs if s is not main[0]))
            if ch.get("skip"):
                d.update({"session": None, "strength": [], "focus": "休息", "track": "无",
                          "external": False, "external_name": ""})
    plan = pe.apply_weekday_rules(plan, skip, groups)
    # 周日规则清空后若训练天数不足（如跳过星期与已生成训练日重叠），按剩余可排日期补足到 N 天
    pe._ensure_training_days(plan, dpw, skip)
    plan["adjust_note"] = note
    plan["adjusted_at"] = datetime.now(BJ).isoformat()
    ws.stamp_plan(plan, start_obj, reset_flags=True)
    pe.PLAN_FILE.write_text(json.dumps(plan, ensure_ascii=False, indent=2), encoding="utf-8")
    return plan


def get_plan(req):
    ver = version_of(pe.PLAN_FILE)

    def _build():
        plan = pe.get_plan()
        info = ws.plan_info(plan) if isinstance(plan, dict) else None
        arch = ws.get_week(info["week_key"]) if info else None
        return {
            "plan": plan,
            "week": info,
            "week_saved": ({"week_key": arch.get("week_key"), "saved_at": arch.get("saved_at", "")} if arch else None),
            "version": ver,
        }

    req.json(200, memo(("plan", ver, version_of(ws.WEEK_FILE)), _build))


def get_plan_weeks(req):
    today = datetime.now(BJ).date()
    cur_plan = pe.get_plan()
    req.json(200, {
        "today": today.isoformat(),
        "current_week": ws.week_info(today),
        "current_plan_week": ws.plan_info(cur_plan) if isinstance(cur_plan, dict) else None,
        "weeks": ws.list_weeks(),
    })


def get_goal(req):
    week_s = req.arg("week").strip()
    now = datetime.now(BJ)
    today_iso = now.date().isoformat()
    gver = version_of(pe.GOAL_FILE)
    plan = memo(("goal_plan", gver), pe.get_goal_plan)
    st = memo(("goal_state", gver, week_s, today_iso),
              lambda: pe.goal_week_state(plan, week_s or None) if isinstance(plan, dict) else None)
    target = memo(("goal_target", gver, today_iso,
                   version_of(pce.STATS_FILE), version_of(pce.OVERRIDE_FILE)),
                  lambda: pe.goal_target_view(plan))
    score = memo(("body_score", today_iso, version_of(pe.BODY_DAILY_FILE)),
                 pe.body_state_score)
    req.json(200, {
        "plan": plan,
        "week_state": st,
        "target": target,
        "today": now.isoformat(timespec="seconds"),
        "body_score": score,
        "version": gver,
    })


def post_plan_generate(req):
    # 与「按调整重排」共用一套规则：本周天数、备注、跳过星期、固定活动、逐日改动
    plan = adjust_plan(req.body)
    req.json(200, {"ok": True, "plan": plan})


def post_plan_adjust(req):
    plan = adjust_plan(req.body)
    req.json(200, {"ok": True, "plan": plan})


def post_plan_restore(req):
    # 恢复默认=用当前数据重新生成（等价于 generate）
    dpw = int(req.body.get("days_per_week") or 4)
    plan = pe.generate_plan(max(1, min(7, dpw)))
    req.json(200, {"ok": True, "plan": plan})


def post_plan_save(req):
    plan = pe.get_plan()
    if not isinstance(plan, dict) or not plan.get("days"):
        raise RuntimeError("尚无当前计划，无法保存")
    saved_at = datetime.now(BJ).isoformat(timespec="seconds")
    entry, replaced = ws.save_plan(plan, saved_at=saved_at)
    plan["saved_at"] = saved_at
    ws.stamp_plan(plan)
    pe.PLAN_FILE.write_text(json.dumps(plan, ensure_ascii=False, indent=2), encoding="utf-8")
    req.json(200, {"ok": True, "replaced": replaced, "saved_at": saved_at,
                   "week_key": entry["week_key"], "week_year": entry["week_year"],
                   "week_no": entry["week_no"], "week_start": entry["week_start"],
                   "week_end": entry["week_end"], "plan": plan})


def post_plan_delete_week(req):
    # 删除某周已保存的计划留档（只删 week_plans.json 条目，不动评价/RPE/活动/当前计划）
    body = req.body
    week = str(body.get("week") or body.get("week_key") or "").strip()
    if not week:
        raise RuntimeError("缺少周次参数 week")
    entry = ws.delete_week(week)
    if entry is None:
        raise RuntimeError(f"该周没有已保存的计划留档：{week}")
    # 若该留档来自目标计划「保存为当周计划」，同步清掉目标计划缓存里的保存标记
    gk = str(entry.get("goal_week_key") or "")
    if gk:
        try:
            raw = pe.load_json(pe.GOAL_FILE, None)
            ent = (raw.get("weeks") or {}).get(gk) if isinstance(raw, dict) else None
            if isinstance(ent, dict) and ent.pop("saved_at", None) is not None:
                pe.GOAL_FILE.write_text(json.dumps(raw, ensure_ascii=False, indent=2), encoding="utf-8")
        except Exception:
            pass
    req.json(200, {"ok": True, "week_key": entry.get("week_key", week),
                   "week_year": entry.get("week_year"), "week_no": entry.get("week_no"),
                   "week_start": entry.get("week_start"), "week_end": entry.get("week_end"),
                   "origin": entry.get("origin", "regular")})


def post_plan_load(req):
    # 回到计划：week_key="default" 重新生成默认计划；否则加载已保存的某周计划并对齐到本周
    body = req.body
    week_key = str(body.get("week_key") or "default").strip()
    if week_key in ("", "default"):
        plan = pe.generate_plan(4)
        req.json(200, {"ok": True, "plan": plan, "mode": "default"})
        return
    entry = ws.get_week(week_key)
    if not entry:
        raise RuntimeError("未找到该周已保存的计划：" + week_key)
    today = datetime.now(BJ).date()
    target_monday = ws.monday_of(today)
    plan = ws.load_plan_for_week(entry, target_monday)
    pe._mark_past_days(plan.get("days") or [], today)
    try:
        racee.apply_day_rules(plan.get("days") or [], pce.effective())
    except Exception:
        pass
    pe._mark_past_days(plan.get("days") or [], today)
    plan["loaded_at"] = datetime.now(BJ).isoformat(timespec="seconds")
    ws.stamp_plan(plan, target_monday)
    pe.PLAN_FILE.write_text(json.dumps(plan, ensure_ascii=False, indent=2), encoding="utf-8")
    req.json(200, {"ok": True, "plan": plan, "mode": "saved",
                   "loaded_from": plan.get("loaded_from"), "week": ws.week_info(target_monday)})


def post_goal_clear(req):
    removed = pe.clear_goal_plan()
    req.json(200, {"ok": True, "removed": removed, "version": version_of(pe.GOAL_FILE)})


def post_goal_generate(req):
    body = req.body
    dpw = int(body.get("days_per_week") or 4)
    dpw = max(1, min(7, dpw))
    plan = pe.generate_goal_plan(body.get("goal", ""), body.get("goal_date", ""), dpw,
                                 start_date=body.get("start_date"), cutoff=body.get("cutoff"),
                                 start_cycle=body.get("start_cycle"), start_week=body.get("start_week"),
                                 resume_note=body.get("resume_note") or "")
    req.json(200, {"ok": True, "plan": plan})


def post_goal_week_generate(req):
    # 为长期目标计划的某一周生成详细课表（缓存进 goal_plan.weeks）
    body = req.body
    week = body.get("week") or body.get("week_key")
    plan, st = pe.generate_goal_week(week, force=bool(body.get("force")))
    req.json(200, {"ok": True, "plan": plan, "week_state": st})


def post_goal_save_week(req):
    # 把目标计划中当前查看的那一周课表保存为「当周计划」（写入 week_plans.json → 历史计划可查）
    body = req.body
    week = body.get("week") or body.get("week_key")
    plan = pe.get_goal_plan()
    if not isinstance(plan, dict):
        raise RuntimeError("尚未生成目标训练计划")
    st = pe.goal_week_state(plan, week)
    if not st.get("in_range"):
        raise RuntimeError(f"该周不在目标计划范围内（计划共 {st.get('total_weeks')} 周）")
    if not st.get("days"):
        raise RuntimeError("该周尚未生成详细课表：请先点「生成本周详细课表」再保存")
    wp = copy.deepcopy(plan)
    wp["days"] = copy.deepcopy(st["days"])
    for k in ("weeks", "weekly_plan", "resume", "resume_note", "current_week", "overview"):
        wp.pop(k, None)
    wp["plan_scope"] = "目标周"
    wp["cycle"] = st["cycle"]
    wp["cycle_phase"] = st["cycle_phase"]
    wp["week_abs"] = st["abs_week"]
    wp["week_in_cycle"] = st["week_in_cycle"]
    wp["cycle_week_total"] = st["cycle_week_total"]
    saved_at = datetime.now(BJ).isoformat(timespec="seconds")
    entry, replaced = ws.save_plan(wp, saved_at=saved_at, extra={
        "origin": "goal", "review_key": f"goal:{st['week_start']}",
        "cycle": st["cycle"], "cycle_phase": st["cycle_phase"],
        "week_abs": st["abs_week"], "week_in_cycle": st["week_in_cycle"],
        "cycle_week_total": st["cycle_week_total"], "goal_week_key": st["week_key"],
    })
    # 在目标计划缓存里记下该周的保存时间（仅保存标记）
    try:
        raw = pe.load_json(pe.GOAL_FILE, None)
        if isinstance(raw, dict):
            ent = (raw.get("weeks") or {}).get(st["week_key"])
            if isinstance(ent, dict):
                ent["saved_at"] = saved_at
                pe.GOAL_FILE.write_text(json.dumps(raw, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass
    req.json(200, {"ok": True, "replaced": replaced, "saved_at": saved_at,
                   "week_key": entry["week_key"], "week_year": entry["week_year"],
                   "week_no": entry["week_no"], "week_start": st["week_start"],
                   "week_end": st["week_end"]})


GET = {
    "/api/plan": get_plan,
    "/api/plan/weeks": get_plan_weeks,
    "/api/goal": get_goal,
}

POST = {
    "/api/plan/generate": post_plan_generate,
    "/api/plan/adjust": post_plan_adjust,
    "/api/plan/restore": post_plan_restore,
    "/api/plan/save": post_plan_save,
    "/api/plan/delete_week": post_plan_delete_week,
    "/api/plan/load": post_plan_load,
    "/api/goal/clear": post_goal_clear,
    "/api/goal/generate": post_goal_generate,
    "/api/goal/week/generate": post_goal_week_generate,
    "/api/goal/save_week": post_goal_save_week,
}
