"""Turn the Vireon facts (built from vireon-data/*.csv) into a six-agent game scenario (schema v2).

Called by build_facts.py. Every number in the scenario is either a fact value or computed here from
facts with the game rules in RULES below (documented, and shipped inside the scenario as "rules").
The generic engine (js/core/engine.js) then only adds, sets and compares numbers.
"""
import re
from datetime import date

# Game rules: modelling choices, not data. Shipped in the scenario so the UI can show them.
RULES = {
    "SURCHARGE_FROM": ("us.pump_surcharge_pct", "Separator surcharge = the surcharge already on the US pump list"),
    "PARTNER_DUTIABLE_SHARE": (0.5, "With a US partner doing final assembly, only EU modules (half of list value) pay duty"),
    "PARTNER_FEE_SHARE": (0.03, "US partner assembly fee, share of list value"),
    "PARTNER_SETUP_EURM": (0.5, "One-off partner set-up, EUR M, paid from the growth budget"),
    "PARTNER_BRNO_SHARE": (0.5, "Brno keeps half the US hours (modules); shown as equivalent extra capacity"),
    "TEMP_FITTERS": (2, "Temp fitters hired by the Brno fix"),
    "ONBOARD_WEEKS": (4, "Weeks before a temp fitter is productive"),
    "FIX_OVERTIME_H": (30, "Overtime hours a week in the quarter the Brno fix is played"),
    "BRNO_FIX_COST_EURM": (0.25, "Temp fitters + overtime, EUR M per quarter, from the growth budget"),
    "WEEKS_PER_QUARTER": (13, "Weeks in a quarter"),
    "RENEWAL_DISCOUNT_PCT": (10, "Discount on every renewal due when discounts are offered; paid from the growth budget"),
    "HR_RENEG_COMMISSION_PTS": (1, "Harbor Ridge's price for moving the rebate off the growth budget (waived if the US gets budget)"),
    "HR_DEMAND_COMMISSION_PTS": (2, "Turn-3 event: Harbor Ridge asks for more commission if the US gets no budget"),
    "TALLGRASS_CUT_PCT": (3, "Turn-3 event: Vireon matches a US list-price cut"),
    "DEAL_PROB_ANNOUNCED": (62, "Prediction market after the deal is announced (ratification pending)"),
    "DEAL_PROB_Q3": (66, "Prediction market at end of Q3 (still pending)"),
    "DEAL_EFFECTIVE": ("2027-08-01", "Duty returns to the pre-November separator rate from this date"),
    "OFFCYCLE_FRICTION": (15, "Alignment points lost for one quarter when pay is rewritten outside the December review (the plan changes only at the start of a fiscal year)"),
    "SALES_PIVOT_PENALTY": (15, "Alignment lost when sales chases the reopening US while pay still points there"),
    "SEA_SPEND_MOMENTUM": (12, "SEA traction points added by putting the whole budget behind Southeast Asia (half the budget = half the points)"),
    "US_SPEND_WINRATE": (3, "US win-rate points added by putting the whole budget behind the US (half the budget = half the points)"),
    "SEA_MATURES": (2, "SEA traction points added each later round by a full SEA budget (pipeline matures)"),
    "US_MATURES": (1, "US win-rate points added each later round by a full US budget"),
    "FINANCE_DRAG": (2, "Win-rate points lost when finance tightens approvals after discounting"),
    "SERVICE_DRAW": (0.3, "EUR M of growth budget lost when service coverage is cut or renewals fall below the red line"),
    "WIN_RED": (33, "US win rate red line (12-month actual: 40.6%)"),
    "WIN_AMBER": (38, "US win rate amber line"),
    "WIN_GOOD": (48, "US win rate healthy value"),
    "SEA_RED": (35, "SEA traction red line (today = 50)"),
    "SEA_AMBER": (45, "SEA traction amber line"),
    "SEA_GOOD": (75, "SEA traction healthy value"),
    "ALIGN_AMBER": (60, "Team alignment amber line"),
    "ALIGN_RED": (40, "Team alignment red line"),
}
R = {k: v[0] for k, v in RULES.items()}


def build(facts):
    F = {x["id"]: x["value"] for x in facts}
    fx = {x["id"]: x for x in facts}

    def eur(v):
        return "EUR {:,.0f}".format(v)

    def nice_date(s):
        y, m, d = (int(p) for p in s.split("-"))
        return date(y, m, d).strftime("%-d %b %Y")

    # ---------------------------------------------------------------- margin model (from the 11 open orders)
    k = F["orders.cogs_ratio"]
    c0 = F["co.hr_commission_pct"] / 100
    sur = F[R["SURCHARGE_FROM"]] / 100
    pp_share = F["orders.pp_share"]
    d15, d5 = F["tariff.sep_current"], F["tariff.sep_previous"]
    d_q3 = (d15 + 2 * d5) / 3  # deal from 1 Aug: July at 15%, Aug + Sep at 5%

    def margin(duty, share=0.0, partner=False, comm=c0, cut=0.0):
        net = (1 - comm) * (1 + sur * share - cut)
        dutiable = R["PARTNER_DUTIABLE_SHARE"] if partner else 1
        fee = R["PARTNER_FEE_SHARE"] if partner else 0
        return (net - k - duty / 100 * dutiable - fee) / net * 100

    r2 = lambda v: round(v, 2)
    SHARES = {"hold": 0.0, "pp": 1 - pp_share, "all": 1.0}
    m15 = margin(d15)
    sur_all = r2(margin(d15, 1) - m15)
    sur_pp = r2(margin(d15, 1 - pp_share) - m15)
    pp_under_sur = r2(margin(d15, 1 - pp_share) - margin(d15, 1))

    # ---------------------------------------------------------------- alignment (incentive plan components)
    comps = [  # (fact, scores by budget, rewritable)
        ("inc.sales_bonus", {"sea": -1, "split": 0, "us": 1}, True),
        ("inc.us_entry_bonus", {"sea": -1, "split": 0, "us": 1}, True),
        ("inc.accelerator", {"sea": -1, "split": 0, "us": 1}, True),
        ("inc.sea_quotas", {"sea": 0, "split": 0, "us": 0}, True),
        ("inc.sea_new_hires", {"sea": -1, "split": -1, "us": 0}, True),
        ("inc.lti", {"sea": -1, "split": 0, "us": 1}, False),  # needs the board
    ]

    def align(budget, rewritten):
        sc = [1 if (rewritten and rw) else s[budget] for _, s, rw in comps]
        return int(round(50 + 50 * sum(sc) / len(sc) + 1e-9))

    # ---------------------------------------------------------------- Brno
    hpf = F["brno.hours_per_fitter"]
    wq = R["WEEKS_PER_QUARTER"]
    temps_fresh = R["TEMP_FITTERS"] * hpf * (wq - R["ONBOARD_WEEKS"]) / wq
    temps_full = R["TEMP_FITTERS"] * hpf
    fix_now = r2(temps_fresh + R["FIX_OVERTIME_H"])
    steady = F["brno.plan_fitters_us"] * hpf - F["brno.plan_absence"]
    actual = F["brno.latest_actual_hours"]
    partner_equiv = F["brno.threshold"] * R["PARTNER_BRNO_SHARE"]
    rows = sorted(fx["orders.count"]["rows"], key=lambda o: o["ship"], reverse=True)

    def slips(cap):
        short = max(0, F["brno.hours_needed_total"] - cap * F["brno.weeks_to_last_ship"])
        out, cov = [], 0
        for o in rows:
            if cov >= short:
                break
            out.append(o)
            cov += o["hours"]
        return out, short

    slip_nofix, _ = slips(actual)
    slip_fix, _ = slips(actual + fix_now)

    def slip_text(sl):
        return "%d order%s (%s list) ship late: %s." % (len(sl), "s" if len(sl) != 1 else "", eur(sum(o["value"] for o in sl)),
                                                       ", ".join("%s %s" % (o["order_id"], o["customer"]) for o in sl))

    # ---------------------------------------------------------------- renewals per turn
    rate_list, rate_disc = F["ren.discount_lapse_rate"], F["ren.pre_tariff_lapse_rate"]
    ren = {}
    for t in (1, 2, 3):
        N = F["ren.window%d_due" % t]
        V = F["ren.window%d_value" % t]
        pp_due = [x for x in F["ren.window%d_pp" % t].split(",") if x]
        neg = [x for x in F["ren.window%d_negotiating" % t].split(",") if x]
        pool = N - len(pp_due) - len(neg)
        lap_l = int(round(pool * rate_list)) + len(neg)
        lap_d = int(round(pool * rate_disc))
        ren[t] = dict(N=N, V=V, pp=pp_due, set_list=r2((N - lap_l) / N * 100), set_disc=r2((N - lap_d) / N * 100),
                      lap_l=lap_l, lap_d=lap_d, pp_delta=r2(-len(pp_due) / N * 100),
                      cost=r2(V * R["RENEWAL_DISCOUNT_PCT"] / 100 / 1e6))
    ppname = lambda cid: fx["pp." + cid]["label"]
    ppval = lambda cid: fx["pp." + cid]["service_value"]

    # ---------------------------------------------------------------- lost-on-price trailing 12 months at end of Q3
    series = [(m, lost, price) for m, lost, price in fx["lop.monthly_lost_avg"]["series"]]
    per = int(round(F["lop.monthly_lost_avg"]))
    months = ["2026-11", "2026-12"] + ["2027-%02d" % i for i in range(1, 10)]
    for mo in months:
        share = F["lop.pre_tariff_share"] if mo >= R["DEAL_EFFECTIVE"][:7] else F["lop.t12_latest"]
        series.append((mo, per, int(round(per * share / 100))))
    last = series[-12:]
    lop_q3 = round(sum(x[2] for x in last) / sum(x[1] for x in last) * 100, 1)

    # ---------------------------------------------------------------- conditions
    def T(n): return {"round": n}
    def ALL(*xs): return {"all": list(xs)}
    def ANY(*xs): return {"any": list(xs)}
    def NOT(x): return {"not": x}
    def AG(agent, lever=None, hurt=False):
        c = {"agent": agent}
        if lever is not None:
            c["lever"] = lever
        if hurt:
            c["hurt"] = True
        return c
    def LAST(agent, lever=None):
        c = {"agentLast": agent}
        if lever is not None:
            c["lever"] = lever
        return c
    SEA, US, SPLIT = {"alternative": "sea"}, {"alternative": "us"}, {"alternative": "split"}
    SEA_OR_SPLIT = ANY(SEA, SPLIT)
    SUR = {"flag": "pricing", "is": "surcharge"}
    HOLDP = {"flag": "pricing", "is": "hold"}
    PPG = {"played": "pp_grant"}
    INC = ANY({"played": "incentives"}, {"played": "budget_sea_pay"})  # pay rewritten, later or in the December review
    FIX = {"played": "brno_fix"}
    ASM = {"played": "us_assembly"}
    DEAL = {"flag": "deal"}
    NODEAL = {"flag": "world", "is": "nodeal"}  # the alternative world the board summary also tests
    REN_DISC = {"flag": "renewals", "is": "discount"}
    PARTNER_LIVE = ALL({"played": "us_assembly"}, NOT({"playedNow": "us_assembly"}))
    BRNO_SHORT = {"meter": "brno", "below": F["brno.threshold"]}
    pp_angry = ALL(SUR, NOT(PPG), NOT(REN_DISC))

    owner = lambda pid: "%s (%s)" % (fx["person." + pid]["label"], fx["person." + pid]["value"].split(",")[0])
    ppname = lambda cid: fx["pp." + cid]["label"]
    ppval = lambda cid: fx["pp." + cid]["service_value"]
    sha = lambda *ids: [i for i in ids if i in fx]

    def fxe(meter, delta, label=""):
        e = {"meter": meter, "delta": round(delta, 2)}
        if label:
            e["label"] = label
        return e

    # ---------------------------------------------------------------- scenario frame
    tb = F["budget.total"]
    sc = {
        "schemaVersion": 2,
        "id": "vireon",
        "preset": True,
        "company": {
            "name": "Vireon",
            "industry": "Industrial pumping, dosing equipment and separators",
            "size": "%s; %s employees" % (F["co.revenue"], "{:,}".format(2120)),
            "markets": ["Finland", "Czechia", "Singapore", "United States", "7 European sales offices"],
            "description": "Makes dosing pumps and separators for water utilities and food processors. Strategy: grow internationally.",
        },
        "decision": {
            "question": "Where should the EUR %gM 2027 spearhead budget go?" % tb,
            "move": "Make Southeast Asia the 2027 spearhead market (sales director's proposal)",
            "context": "The US tariff response (hold prices, surcharge, or US final assembly) is still open. After your decision, six agents act in their own interest, and what they do decides the next decision.",
            "horizon": "Q1–Q3 2027",
            "rounds": 3,
            "roundLabels": ["Q1 2027", "Q2 2027", "Q3 2027"],
            "roundNotes": ["Decisions in Dec 2026; covers Dec 2026 – Mar 2027", "Apr – Jun 2027", "Jul – Sep 2027"],
        },
        "initialFlags": {"pricing": "hold", "renewals": "list"},
        "rules": [{"id": k, "value": v[0], "note": v[1]} for k, v in RULES.items()],
    }

    sc["meters"] = [
        {"id": "margin", "name": "US margin", "icon": "percent", "role": "finance", "unit": "%", "decimals": 1,
         "start": F["orders.margin_15"], "min": 0, "max": 40, "red": F["orders.margin_15"], "amber": F["orders.margin_10"], "good": F["orders.margin_5"],
         "higherIsBetter": True,
         "explanation": "Margin on US separator shipments.",
         "why": "The US tariff decides whether the US is worth the spearhead money; margin is where it shows first.",
         "formula": "(net − cost of goods − duty) ÷ net; net = list × (1 − %g%% commission) × (1 + surcharge). Reproduces %g%% at 5%% duty and %g%% at 15%%." % (F["co.hr_commission_pct"], F["orders.margin_5"], F["orders.margin_15"]),
         "facts": ["orders.margin_5", "orders.margin_10", "orders.margin_15", "orders.cogs_ratio"]},
        {"id": "renewals", "name": "Service renewals", "icon": "heart", "role": "customer", "unit": "%", "decimals": 0,
         "start": F["ren.latest_rate"], "min": 50, "max": 100, "red": F["ren.red_line"], "amber": F["ren.threshold"], "good": F["ren.best_recent"],
         "higherIsBetter": True,
         "explanation": "Share of US service contracts due this quarter that renew. Each quarter starts from the contracts due; agents move it from there.",
         "why": "Service is the recurring US revenue the price decisions put at risk.",
         "formula": "Renewed ÷ due in the quarter. Baseline lapses = round(contracts × lapse rate) + named cases; rate %.1f%% at list price, %.1f%% with discounts. Agents add or remove points on top." % (rate_list * 100, rate_disc * 100),
         "facts": ["ren.latest_rate", "ren.threshold", "ren.discount_lapse_rate", "ren.pre_tariff_lapse_rate"]},
        {"id": "brno", "name": "Brno capacity", "icon": "gear", "role": "operations", "unit": "h/wk", "decimals": 0,
         "start": F["brno.recorded_reading"], "min": 200, "max": 520, "red": F["brno.red_line"], "amber": F["brno.threshold"], "good": F["brno.full_staffed_hours"],
         "higherIsBetter": True,
         "explanation": "Assembly hours a week Brno gives to US orders. Starts at the decision record's 410; the weekly sheet says 368.",
         "why": "The 11 open US orders need %d hours (%d h/week) to ship on time; late orders go to Tallgrass." % (F["brno.hours_needed_total"], F["brno.required_per_week"]),
         "formula": "Fitters on US orders × %g h − absence (+ temps, + overtime, + hours moved to a US partner). Q1 starts from the latest actual week." % hpf,
         "facts": ["brno.recorded_reading", "brno.latest_actual_hours", "brno.required_per_week", "brno.hours_needed_total", "brno.hours_per_fitter"]},
        {"id": "budget", "name": "Growth budget", "icon": "wallet", "role": "cash", "unit": "EUR M", "decimals": 2,
         "start": tb, "min": 0, "max": tb, "red": tb - F["budget.two_smallest_lines"],
         "amber": tb - F["budget.smallest_line"], "good": tb, "higherIsBetter": True,
         "explanation": "EUR M of the spearhead budget still free after unplanned draws.",
         "why": "Unbudgeted fixes come out of the same pot as the spearhead plan.",
         "formula": "%g − draws (Brno fix, partner set-up, renewal discounts, service shortfalls). Amber when the smallest plan line (%g) is gone; red when the two smallest (%g) are." % (tb, F["budget.smallest_line"], F["budget.two_smallest_lines"]),
         "facts": ["budget.total", "budget.smallest_line", "budget.two_smallest_lines"]},
        {"id": "alignment", "name": "Team alignment", "icon": "people", "role": "people", "unit": "/100", "decimals": 0,
         "start": 50, "min": 0, "max": 100, "red": R["ALIGN_RED"], "amber": R["ALIGN_AMBER"], "good": 100, "higherIsBetter": True,
         "explanation": "How well the 2027 incentive plan pays people for the chosen strategy. 50 until the budget is chosen.",
         "hint": "Does 2027 pay back the plan? 50 = neutral",
         "why": "People follow their pay. A plan nobody is paid to execute stalls.",
         "formula": "round(50 + 50 × average component score) over 6 incentive-plan rows (+1 pays for it, 0 neutral, −1 pulls elsewhere). SEA %d, split %d, US %d; after a rewrite %d / %d / %d." % (
             align("sea", False), align("split", False), align("us", False), align("sea", True), align("split", True), align("us", True)),
         "facts": ["inc.sales_bonus", "inc.accelerator", "inc.sea_new_hires", "inc.lti", "inc.review"]},
        {"id": "winrate", "name": "US win rate", "icon": "target", "role": "market", "unit": "%", "decimals": 1,
         "start": F["pipe.win_rate_12m"], "min": 20, "max": 60, "red": R["WIN_RED"], "amber": R["WIN_AMBER"], "good": R["WIN_GOOD"], "higherIsBetter": True,
         "explanation": "Share of closed US deals Vireon wins (last 12 months: 88 of 217).",
         "why": "Rivals win share when Vireon is expensive or late; this is where it shows.",
         "formula": "Won ÷ closed deals in the Harbor Ridge pipeline. Agents move it by points; red/amber/healthy lines are game assumptions (see rules).",
         "facts": ["pipe.win_rate_12m", "pipe.top_competitors", "lop.t12_latest"]},
        {"id": "sea", "name": "SEA traction", "icon": "trend", "role": "growth", "unit": "/100", "decimals": 0,
         "start": 50, "min": 0, "max": 100, "red": R["SEA_RED"], "amber": R["SEA_AMBER"], "good": R["SEA_GOOD"], "higherIsBetter": True,
         "explanation": "Momentum of the Southeast Asia push: pipeline, hiring and distributor activity. 50 = today.",
         "hint": "Momentum index: 50 = today",
         "why": "The spearhead only pays if the market it backs actually gains traction.",
         "formula": "Spearhead spend adds points; slow hiring, local-content rules, regional rivals and a sales team pulled to the US take them away. Lines are game assumptions.",
         "facts": ["mkt.sea_growth_pct", "mkt.sea_abs_growth", "hc.singapore_latest", "evt.sea_competitor"]},
    ]
    def bands(iid):
        """The instrument's own bands (instruments.csv): weakened from, not holding from, and which way is worse."""
        w, n = fx["inst.%s.weakened" % iid], fx["inst.%s.not_holding" % iid]
        return {"worsens": n["worsens"], "weakened": w["value"], "notHolding": n["value"], "text": "%s %s" % (w["note"], n["note"]), "facts": [w["id"], n["id"]]}

    sc["signals"] = [
        {"id": "duty", "name": "US duty rate on EU pumps", "unit": "%", "decimals": 1, "start": F["duty.latest"], "explanation": "Effective US duty rate on EU dosing-pump imports (USITC, monthly).", "facts": ["duty.latest", "duty.threshold"], "bands": bands("us-duty-rate")},
        {"id": "prob", "name": "Tariff-end probability", "unit": "%", "decimals": 0, "start": F["prob.latest"], "explanation": "Prediction market: US tariffs on EU goods end within 12 months.", "facts": ["prob.latest", "prob.threshold"], "bands": bands("tariffs-end-probability")},
        {"id": "lop", "name": "Lost on price (12 mo)", "unit": "%", "decimals": 1, "start": F["lop.t12_latest"], "explanation": "Share of lost US deals with price as the reason, trailing 12 months.", "facts": ["lop.t12_latest", "lop.month_latest", "lop.threshold"], "bands": bands("lost-on-price")},
    ]

    # ---------------------------------------------------------------- the player's options
    def option(oid, name, category, cost, summary, description, effects=None, **kw):
        o = {"id": oid, "name": name, "category": category, "cost": cost, "summary": summary, "description": description, "effects": effects or []}
        o.update(kw)
        return o

    def budget_option(alt, oid, name, summary, desc, cost, facts_, sea, winrate, push, why, rewritten=False):
        eff = [{"meter": "alignment", "set": align(alt, rewritten), "label": "Pay rewritten in the December review" if rewritten else "Incentive plan vs this budget", "facts": ["inc.sales_bonus", "inc.accelerator"] + (["inc.review"] if rewritten else [])}]
        if sea:
            eff.append(fxe("sea", sea, "Spearhead spend behind Southeast Asia"))
        if winrate:
            eff.append(fxe("winrate", winrate, "Spearhead spend behind the US"))
        ongoing = []
        if sea:
            ongoing.append(fxe("sea", R["SEA_MATURES"] * sea / R["SEA_SPEND_MOMENTUM"], "The spearhead pipeline matures"))
        if winrate:
            ongoing.append(fxe("winrate", R["US_MATURES"] * winrate / R["US_SPEND_WINRATE"], "The US push matures"))
        return option(oid, name, "decision", cost, summary, desc, eff, ongoing=ongoing, alternative=alt, facts=facts_, pushback=push, pushbackWhy=why, icon="flag")

    first = {
        "id": "budget", "round": 1, "question": sc["decision"]["question"], "context": sc["decision"]["context"],
        "options": [
            budget_option("sea", "budget_sea", "SEA spearhead (EUR %gM)" % tb, "Fund the sales director's Southeast Asia plan.",
                          "Sales expansion in Singapore, Jakarta and Ho Chi Minh City; distributors; fairs; application engineering. Southeast Asia grows %g%% a year." % F["mkt.sea_growth_pct"],
                          "EUR %gM to Southeast Asia" % tb, ["budget.line1", "budget.line2", "mkt.sea_growth_pct", "mkt.sea_abs_growth"], R["SEA_SPEND_MOMENTUM"], 0,
                          ["sales", "employees", "legislation"], {"sales": "Their bonus pays %d%% on US bookings." % F["inc.sales_bonus_us_weight"], "employees": "New Singapore hires get no commission for %d months." % F["inc.sea_no_commission_months"], "legislation": "Indonesia and Thailand are drafting local-content rules."}),
            # The strengthened proposal: the December review is the only regular window to change 2027 pay (inc.review).
            budget_option("sea", "budget_sea_pay", "SEA spearhead + December pay rewrite", "Fund the Southeast Asia plan and point 2027 pay at it.",
                          "Same EUR %gM plan. In the December review, bonus, accelerator, quotas and new-hire commission follow Southeast Asia; the executive LTI still needs the board." % tb,
                          "EUR %gM to Southeast Asia; pay rewritten in December" % tb, ["inc.review", "inc.sales_bonus", "inc.sea_new_hires", "inc.lti", "budget.line1"], R["SEA_SPEND_MOMENTUM"], 0,
                          ["sales", "legislation"], {"sales": "The sales director's own bonus is rewritten.", "legislation": "Indonesia and Thailand are drafting local-content rules."}, rewritten=True),
            budget_option("us", "budget_us", "US spearhead (EUR %gM)" % tb, "Back the market that adds %gx more euros a year." % F["mkt.abs_growth_ratio"],
                          "The US dosing-pump market adds EUR %.1fM a year vs %.1fM in Southeast Asia, but a %g%% tariff applies." % (F["mkt.us_abs_growth"], F["mkt.sea_abs_growth"], d15),
                          "EUR %gM to the US" % tb, ["mkt.abs_growth_ratio", "mkt.us_share_trend", "tariff.sep_current"], 0, R["US_SPEND_WINRATE"],
                          ["competitors", "legislation"], {"competitors": "Tallgrass, Keelson and Bramwell defend a market they already dominate.", "legislation": "The 15% tariff stays while talks drag on."}),
            budget_option("split", "budget_split", "Split %gM / %gM" % (tb / 2, tb / 2), "Half to each market.",
                          "Tests the proposal's third assumption: one market grows revenue faster than two.", "EUR %gM each" % (tb / 2), ["asm.one-market-focus"], R["SEA_SPEND_MOMENTUM"] / 2, R["US_SPEND_WINRATE"] / 2,
                          ["sales", "operations"], {"sales": "The Singapore half gets whatever time the bonus leaves.", "operations": "Two growth stories, one stretched Brno plant."}),
        ],
    }

    sur_cond_all = ALL(NOT(SUR), NOT({"flag": "pp"}))
    sur_cond_pp = ALL(NOT(SUR), {"flag": "pp"})
    pool = [
        option("brno_fix", "Add Brno temp fitters + overtime", "operations", "EUR %gM a quarter" % R["BRNO_FIX_COST_EURM"],
               "%d temp fitters + %d h/week overtime." % (R["TEMP_FITTERS"], R["FIX_OVERTIME_H"]),
               "%d temp fitters (productive after %d weeks) and %d h/week overtime this quarter. Paid from the growth budget." % (R["TEMP_FITTERS"], R["ONBOARD_WEEKS"], R["FIX_OVERTIME_H"]),
               [fxe("brno", fix_now, "Temps (part quarter) + overtime"), fxe("budget", -R["BRNO_FIX_COST_EURM"], "Brno fix from the growth budget"),
                {"meter": "brno", "delta": r2(temps_full - temps_fresh - R["FIX_OVERTIME_H"]), "delay": 1, "label": "Temps fully productive; overtime ends"}],
               ongoing=[fxe("budget", -R["BRNO_FIX_COST_EURM"], "Temp fitters kept on")], once=True, icon="wrench",
               facts=["brno.hours_per_fitter", "brno.max_overtime", "brno.required_per_week"], pushback=["employees"], pushbackWhy={"employees": "Fitters may resent temps and capped overtime."},
               priority=50, requires=ALL({"meter": "brno", "below": 440}),
               boost=[{"when": LAST("operations", "delay_shipments"), "add": 60}]),
        option("incentives", "Rewrite the 2027 incentive plan", "people", "Board approval; one quarter of friction",
               "Point pay at the chosen spearhead.",
               "Outside the December review, so it needs the board and costs a quarter of friction (alignment %d points lower until next quarter). Bonus, accelerator, quotas and new-hire commission follow the chosen market. The executive LTI needs the board." % R["OFFCYCLE_FRICTION"],
               [{"meter": "alignment", "set": align(a, True) - R["OFFCYCLE_FRICTION"], "when": {"alternative": a}, "label": "Pay follows the spearhead, mid-year: one quarter of friction"} for a in ("sea", "split", "us")]
               + [{"meter": "alignment", "delta": R["OFFCYCLE_FRICTION"], "delay": 1, "label": "The mid-year change settles"}],
               once=True, icon="pen", facts=["inc.review", "inc.sales_bonus", "inc.lti"], pushback=["sales", "employees"],
               pushbackWhy={"sales": "The sales director's bonus is rewritten.", "employees": "Quotas reset; some will fear a reorganisation."},
               priority=45, requires=ALL({"meter": "alignment", "below": R["ALIGN_AMBER"]}),
               boost=[{"when": LAST("sales", "chase_market"), "add": 30}, {"when": LAST("employees", "rumours"), "add": 10}]),
        option("pp_grant", "Grant price protection to the %d" % F["orders.pp_count"], "service", "No surcharge on EUR %.2fM of orders" % (F["orders.pp_value"] / 1e6),
               "The %d who asked keep list price." % F["orders.pp_count"],
               "The four customers who asked keep list price even if others pay a surcharge. Their service renewals come up in Dec, Jun and Sep.",
               [{"meter": "margin", "delta": pp_under_sur, "when": SUR, "label": "Surcharge waived for the four"}],
               sets={"pp": True}, once=True, icon="shield", facts=["orders.pp_value", "pp.service_value_total", "evt.pp_request"], pushback=["sales", "customers"],
               pushbackWhy={"sales": "Other customers will ask for the same.", "customers": "The other seven customers will notice."},
               priority=40, boost=[{"when": LAST("customers", ["price_protection", "switch"]), "add": 35}, {"when": SUR, "add": 15}]),
        option("us_surcharge", "Add the %g%% tariff surcharge on separators" % F[R["SURCHARGE_FROM"]], "pricing", "%g%% on separator invoices" % F[R["SURCHARGE_FROM"]],
               "Respond to the US tariff: pass it on.",
               "Same surcharge the pump list already carries. Restores margin; %d customers asked for price protection." % F["orders.pp_count"],
               [{"meter": "margin", "delta": sur_all, "when": sur_cond_all, "label": "Surcharge on all separator invoices"},
                {"meter": "margin", "delta": sur_pp, "when": sur_cond_pp, "label": "Surcharge except the protected four"}],
               sets={"pricing": "surcharge"}, requires=HOLDP, icon="tag", facts=["us.pump_surcharge_pct", "orders.pp_count", "evt.pp_request", "price.us_vs_local"],
               pushback=["customers", "competitors"], pushbackWhy={"customers": "Four customers already asked for price protection.", "competitors": "Keelson has no tariff to pass on."},
               priority=100, boost=[{"when": {"meter": "margin", "below": 20}, "add": 10}]),
        option("us_hold", "Drop the surcharge: hold US list prices", "pricing", "Margin absorbs the duty",
               "Keep list price; absorb the %g%% duty." % d15, "The July 2026 decision. At %g%% duty the separator margin is %g%%." % (d15, F["orders.margin_15"]),
               [{"meter": "margin", "delta": -sur_all, "when": ALL(SUR, NOT({"flag": "pp"})), "label": "Surcharge removed"},
                {"meter": "margin", "delta": -sur_pp, "when": ALL(SUR, {"flag": "pp"}), "label": "Surcharge removed"}],
               sets={"pricing": "hold"}, requires=SUR, icon="lock", facts=["dec.hold-us-prices", "orders.margin_15"], pushback=["sales"],
               pushbackWhy={"sales": "They expect margin pressure to end up as discount requests."},
               priority=20, boost=[{"when": LAST("customers", "switch"), "add": 30}, {"when": LAST("competitors", "undercut"), "add": 25}, {"when": DEAL, "add": 25}]),
        option("us_assembly", "Bring US final assembly forward", "operations", "EUR %gM set-up + %g%% fee" % (R["PARTNER_SETUP_EURM"], R["PARTNER_FEE_SHARE"] * 100),
               "US partner assembles from next quarter.",
               "Live next quarter. Only EU modules (%g%% of value) pay duty; Brno keeps half the US hours." % (R["PARTNER_DUTIABLE_SHARE"] * 100),
               [fxe("budget", -R["PARTNER_SETUP_EURM"], "Partner set-up")]
               + [{"meter": "margin", "delta": r2(margin(d15, sh, True) - margin(d15, sh)), "delay": 1, "when": cond, "label": "Partner assembly live: less duty, partner fee"}
                  for sh, cond in ((0.0, HOLDP), (1 - pp_share, ALL(SUR, {"flag": "pp"})), (1.0, ALL(SUR, NOT({"flag": "pp"}))))]
               + [{"meter": "brno", "delta": partner_equiv, "delay": 1, "label": "Brno only builds modules (equivalent hours freed)"},
                  {"meter": "winrate", "delta": 3, "delay": 1, "label": "US assembly shortens lead times"}],
               once=True, icon="factory", facts=["tariff.sep_current", "brno.threshold"], pushback=["legislation", "employees"],
               pushbackWhy={"legislation": "US trade policy watches 'local assembly' closely.", "employees": "Brno fitters fear losing the US work."},
               priority=35, boost=[{"when": LAST("operations", "delay_shipments"), "add": 15}, {"when": LAST("competitors", "leadtime"), "add": 20}]),
        option("ren_discount", "Offer renewal discounts", "service", "%d%% off renewals due" % R["RENEWAL_DISCOUNT_PCT"],
               "Trade margin for retention.",
               "The alternative the June decision rejected. Cost comes from the growth budget.",
               [e for n in (1, 2, 3) for e in (
                   {"meter": "renewals", "set": ren[n]["set_disc"], "when": T(n), "label": "This quarter's renewals"},
                   {"meter": "budget", "delta": -ren[n]["cost"], "when": T(n), "label": "Discount cost"})],
               sets={"renewals": "discount"}, requires={"flag": "renewals", "is": "list"}, icon="percent", facts=["dec.renew-service-contracts", "ren.pre_tariff_lapse_rate"],
               pushback=["sales", "customers"], pushbackWhy={"sales": "They will use it as a precedent for new deals.", "customers": "Contracts not yet due will wait for the same offer."},
               priority=30, boost=[{"when": LAST("customers", ["discount_demand", "switch"]), "add": 30}, {"when": {"meter": "renewals", "below": 85}, "add": 20}]),
        option("hr_reneg", "Renegotiate Harbor Ridge rebate", "partner", "+%d pt commission unless the US gets budget" % R["HR_RENEG_COMMISSION_PTS"],
               "Move the %g%% rebate off the growth budget." % F["hr.rebate_pct"],
               "The distributor rebate is paid from the international growth budget. Harbor Ridge wants something back.",
               [{"meter": "margin", "delta": r2(margin(d15, 0, comm=c0 + R["HR_RENEG_COMMISSION_PTS"] / 100) - m15), "when": SEA, "label": "+%d pt commission" % R["HR_RENEG_COMMISSION_PTS"]}],
               sets={"hrReneg": True}, once=True, requires=NOT(US), icon="handshake", facts=["inc.hr_rebate", "hr.rebate_pct", "co.hr_commission_pct"],
               pushback=["sales"], pushbackWhy={"sales": "Harbor Ridge sells for Vireon and carries rivals' lines too."},
               priority=15, boost=[{"when": DEAL, "add": 25}]),
        option("shift_us", "Respond to the tariff deal: move EUR 2M to the US", "growth", "EUR 2M of the spearhead budget",
               "Re-aim part of the budget at the reopening US market.",
               "The deal puts duty back to %g%% from %s. Shift budget and sellers toward the US before rivals do." % (d5, nice_date(R["DEAL_EFFECTIVE"])),
               [fxe("sea", -5, "Less behind Southeast Asia"), fxe("winrate", 4, "More behind the US"), fxe("alignment", 12, "Pay and plan now point the same way")],
               sets={"shifted": True}, once=True, requires=ALL(DEAL, NOT(US)), icon="trend", facts=["tariff.sep_previous", "mkt.abs_growth_ratio", "prob.threshold"],
               pushback=["employees", "competitors"], pushbackWhy={"employees": "The Singapore team reads it as a retreat.", "competitors": "Tallgrass is ready to defend as duty falls."},
               priority=60, boost=[{"when": DEAL, "add": 40}]),
        option("hold", "Hold course", "hold", "No cost", "Keep current policies and watch the tripwires.",
               "No new move this round. Policies already in place carry on.", [], fallback=True, icon="pause"),
    ]
    followup = {
        "id": "bigmove", "round": [2, 3], "once": False, "priority": 1, "question": "{round}: what is the big move?",
        "context": "The cards on the table are the problems the six agents just created. Pick one; the rest wait.", "options": pool,
    }
    sc["decisions"] = [first, followup]
    sc["proposedPath"] = ["budget_sea", "us_surcharge", "hold"]

    # ---------------------------------------------------------------- agents
    def lever(lid, kind, name, summary, effects, **kw):
        l = {"id": lid, "kind": kind, "name": name, "summary": summary, "effects": [{"meter": m, "min": lo, "max": hi} for m, lo, hi in effects]}
        l.update(kw)
        return l

    def rule(rid, when, lever_id, headline, quote, why, effects=None, reacts=None, facts_=None, chain=None):
        r = {"id": rid, "when": when, "lever": lever_id, "headline": headline, "quote": quote, "why": why, "effects": effects or [], "reactsTo": reacts if reacts is not None else ["player"], "facts": facts_ or []}
        if chain:
            r["chain"] = chain
        return r

    # ---- 1. Competitors
    tall_cut = r2(margin(d_q3, 0, comm=c0 + 0.01, cut=R["TALLGRASS_CUT_PCT"] / 100) - margin(d_q3, 0, comm=c0 + 0.01))
    competitors = {
        "id": "competitors", "category": "competitors", "name": "Tallgrass, Keelson & Bramwell", "short": "Tallgrass, Keelson, Bramwell",
        "objective": "Win US share while Vireon is expensive and slow, and protect their own margin.",
        "cares": [{"meter": "winrate", "weight": 0.4, "wants": "down"}, {"meter": "renewals", "weight": 0.2, "wants": "down"}, {"meter": "brno", "weight": 0.2, "wants": "down"}, {"meter": "sea", "weight": 0.2, "wants": "down"}],
        "private": {"facts": sha("evt.tallgrass_8wk", "pipe.tallgrass_losses", "pipe.keelson_losses", "pipe.top_competitors", "price.us_vs_local", "us.pump_surcharge_pct", "pipe.leadtime_since_tallgrass", "evt.local_price_rise", "evt.sea_competitor", "orders.pp_count", "pp.service_value_total"),
                    "notes": ["Harbor Ridge's own pipeline shows you which four open-order customers asked Vireon for price protection.", "Tallgrass offers 8-week lead times from its second US plant; a regional maker opened a service centre in Ho Chi Minh City."]},
        "levers": [
            lever("undercut", "undercut", "Undercut Vireon's price", "Quote below Vireon where its surcharge opens a gap.", [("winrate", -5, 0), ("margin", -4, 0)]),
            lever("leadtime", "leadtime", "Offer 8-week lead times", "Win on delivery while Vireon's orders slip.", [("winrate", -5, 0)]),
            lever("poach", "poach", "Poach key accounts", "Go after the price-protection customers and service accounts.", [("renewals", -6, 0), ("winrate", -3, 0)]),
            lever("copy", "copy", "Copy the move", "Answer the spearhead with local service and hiring.", [("sea", -6, 0)]),
            lever("match", "match", "Match the price", "Follow any price cut.", [("margin", -3, 0), ("winrate", -2, 0)]),
        ],
        "rules": [
            rule("c_cut", ALL({"roundAtLeast": 3}, DEAL), "undercut", "Tallgrass cuts US list prices %d%% as the duty falls" % R["TALLGRASS_CUT_PCT"],
                 "The tariff years gave us the share; we keep it with a lower list.", "Cutting before Vireon's duty relief lands keeps the share it won during the tariff years.",
                 [fxe("margin", tall_cut, "Vireon has to match"), fxe("winrate", -2)], facts_=sha("evt.tallgrass_8wk", "pipe.tallgrass_losses"), chain="rival cuts price"),
            rule("c_surcharge", SUR, "undercut", "Keelson quotes below Vireon's surcharged price",
                 "No tariff to pass on. We're cheaper.", "US pumps already sit %.0f points above local prices; a surcharge on separators widens the gap." % (F["price.us_vs_local"] - 100),
                 [fxe("winrate", -2.5)], facts_=sha("price.us_vs_local", "pipe.keelson_losses", "us.pump_surcharge_pct"), chain="rival undercuts the surcharge"),
            rule("c_slipped", LAST("operations", "delay_shipments"), "leadtime", "Tallgrass promises 8 weeks, built in the US",
                 "Eight weeks, built here. Ask Vireon what theirs is.", "Late Vireon separators are an opening: %d US deals were lost on lead time since its 8-week offer." % F["pipe.leadtime_since_tallgrass"],
                 [fxe("winrate", -3)], facts_=sha("evt.tallgrass_8wk", "pipe.leadtime_since_tallgrass"), chain="rival sells speed"),
            rule("c_poach", ALL(NOT(PPG), {"roundAtMost": 2}), "poach", "Rivals quote the four customers who asked for protection",
                 "They asked Vireon for a price lock. We will give them one.", "Winning the four open-order customers now also wins their service contracts later.",
                 [fxe("renewals", -3), fxe("winrate", -1)], facts_=sha("orders.pp_count", "pp.service_value_total", "evt.pp_request"), chain="rivals quote the four"),
            rule("c_sea", ALL(SEA_OR_SPLIT, {"roundAtLeast": 2}), "copy", "A regional maker adds service capacity in Ho Chi Minh City",
                 "Local service, same price. Vireon's new sellers are late.", "It takes part of the new demand Vireon's spend creates.",
                 [fxe("sea", -4)], facts_=sha("evt.sea_competitor", "price.sea_vs_local", "inc.sea_new_hires"), chain="regional rival copies"),
            rule("c_us_dig_in", ALL(US, T(1)), "undercut", "Tallgrass and Keelson dig in to defend the US",
                 "Vireon is coming for our accounts. We defend.", "A US spearhead aims at the accounts they already hold.",
                 [fxe("winrate", -2)], facts_=sha("pipe.top_competitors", "pipe.tallgrass_losses"), chain="rivals defend the US"),
            rule("c_quiet", {"roundAtLeast": 1}, "hold", "Rivals watch and wait", "Nothing worth moving on yet.", "No opening that pays for the cost of a move.", [], reacts=[], facts_=[], chain="rivals wait"),
        ],
    }

    # ---- 2. Legislation
    deal_rules = []
    for pname, sh, pc in (("hold", 0.0, HOLDP), ("pp", 1 - pp_share, ALL(SUR, {"flag": "pp"})), ("all", 1.0, ALL(SUR, NOT({"flag": "pp"})))):
        for live in (True, False):
            cond = ALL(T(3), DEAL, pc, PARTNER_LIVE if live else NOT(PARTNER_LIVE))
            delta = r2(margin(d_q3, sh, live) - margin(d15, sh, live))
            deal_rules.append(rule("l_deal_live_%s_%s" % (pname, "partner" if live else "plain"), cond, "deal_live",
                                   "The deal is live: duty back to %g%% from %s" % (d5, nice_date(R["DEAL_EFFECTIVE"])),
                                   "The duty falls from 1 August. Nothing else changes.",
                                   "Duty returns to %g%% (July still at %g%%). End-of-Q3 indicators: duty %.1f%% (tripwire: below %g%%), probability %d%% (above %g%%), lost on price %.1f%% (below %g%%): none of the proposal's tripwires fires." % (
                                       d5, d15, d5, F["duty.threshold"], R["DEAL_PROB_Q3"], F["prob.threshold"], lop_q3, F["lop.threshold"]),
                                   [fxe("margin", delta, "Duty falls from 1 August")], facts_=["tariff.sep_previous", "duty.threshold", "prob.threshold", "lop.threshold"], chain="duty falls"))
    legislation = {
        "id": "legislation", "category": "legislation", "name": "US trade policy & Southeast Asian regulators", "short": "US trade & SEA regulators",
        "objective": "Protect local industry and the public interest: the US uses tariffs as leverage; Indonesia and Thailand favour local content.",
        "cares": [{"meter": "margin", "weight": 0.25, "wants": "down"}, {"meter": "winrate", "weight": 0.25, "wants": "down"}, {"meter": "sea", "weight": 0.5, "wants": "down"}],
        "private": {"facts": sha("tariff.sep_current", "tariff.sep_previous", "tariff.sea_range", "prob.latest", "duty.latest", "prob.threshold", "duty.threshold"),
                    "notes": ["The US tariff is a bargaining chip in EU talks; a deal is being negotiated.", "Indonesia and Thailand are drafting local-content rules for water-utility tenders (game assumption: sizes of effect are modelling choices)."]},
        "levers": [
            lever("deal_announce", "tariff", "Announce a US–EU deal", "A deal is announced; ratification pending.", [], sets={"deal": True}, signals=[{"signal": "prob", "set": R["DEAL_PROB_ANNOUNCED"]}]),
            lever("deal_live", "tariff", "Put the deal into force", "Duty falls back from the effective date.", [("margin", 0, 12)],
                  signals=[{"signal": "duty", "set": d5}, {"signal": "prob", "set": R["DEAL_PROB_Q3"]}, {"signal": "lop", "set": lop_q3}]),
            lever("tariff_up", "tariff", "Raise or keep the tariff", "Keep leverage in the talks.", [("margin", -4, 0)]),
            lever("local_content", "local_content", "Tighten local-content rules", "Local production for water-utility tenders.", [("sea", -8, 0), ("budget", -0.5, 0)]),
            lever("approvals", "approvals", "Slow the approvals", "Longer review for foreign application engineering.", [("sea", -6, 0)]),
            lever("investigation", "investigation", "Open an investigation", "Scrutiny of pricing or the partner model.", [("winrate", -3, 0), ("margin", -2, 0)]),
            lever("delay", "delay", "Delay the decision", "Not this quarter.", [("sea", -4, 0)]),
        ],
        "rules": [rule("l_announce", ALL(T(2), NOT(DEAL), NOT(NODEAL)), "deal_announce", "US–EU tariff deal announced, ratification pending",
                       "We have an agreement in principle. The duty falls once it is ratified.", "Announcing now gives the US leverage before the deal text is final.",
                       [], facts_=["prob.latest", "prob.threshold", "duty.threshold", "tariff.sep_previous"], chain="tariff deal announced")]
                 + deal_rules + [
            rule("l_sea_sea", ALL(T(1), SEA), "local_content", "Indonesia and Thailand draft local-content rules",
                 "Foreign water-utility suppliers will need local production.", "Local-content rules move jobs and value to local industry; a foreign spearhead is the obvious target.",
                 [fxe("sea", -3), fxe("budget", -0.2, "Compliance work")], facts_=sha("tariff.sea_range", "mkt.sea_growth_pct"), chain="local-content rules"),
            rule("l_sea_split", ALL(T(1), SPLIT), "local_content", "Indonesia and Thailand draft local-content rules",
                 "Foreign water-utility suppliers will need local production.", "Local-content rules move jobs and value to local industry.",
                 [fxe("sea", -2)], facts_=sha("tariff.sea_range"), chain="local-content rules"),
            rule("l_us_hold", ALL(T(1), US), "tariff_up", "The %g%% tariff stays; the market sees a %d%% chance it ends" % (d15, F["prob.latest"]),
                 "Still %g%%. Talks, nothing signed." % d15, "Keeping the tariff keeps leverage in the talks.", [], facts_=["tariff.sep_current", "prob.latest", "duty.latest"], chain="tariff stays"),
            rule("l_hold", {"roundAtLeast": 1}, "hold", "Regulators watch; nothing changes this round", "Talks continue.", "No move improves their position this quarter.", [], reacts=[], facts_=sha("tariff.sep_current", "prob.latest"), chain="regulators wait"),
        ],
    }

    # ---- 3. Customers
    cust_rules = []
    for n in (1, 2, 3):
        rr = ren[n]
        names = " and ".join(ppname(c) for c in rr["pp"])
        val = sum(ppval(c) for c in rr["pp"])
        cust_rules.append(rule("u_lapse_%d" % n, ALL(T(n), pp_angry), "switch", "%s let their service contracts lapse" % names,
                               "We asked for protection. We'll go elsewhere.",
                               "%s asked for price protection and got a surcharge; leaving protects their total cost (%s a year of service)." % (names, eur(val)),
                               [fxe("renewals", rr["pp_delta"], "%s lapse" % names)], reacts=["competitors", "player"],
                               facts_=["pp." + c for c in rr["pp"]] + ["evt.pp_request"], chain="protected customer leaves"))
    cust_rules += [
        rule("u_follow", ALL({"roundAtLeast": 3}, LAST("customers", "switch")), "follow_leader", "Other contracts follow Juniper Reach out the door",
             "If they could walk, so can we.", "Following the first customer to leave is the safest way to avoid paying more than they do.",
             [fxe("renewals", -4, "Followers lapse")], facts_=sha("ren.discount_lapse_rate", "ren.q3_lapsed_names"), chain="customers follow the leader"),
        rule("u_demand", ALL(AG("competitors", ["undercut", "match"]), NOT(PPG)), "discount_demand", "Customers show the rival quote and demand a discount",
             "A rival quoted us less. Match it or we move.", "A credible rival quote is the best leverage on price.",
             [fxe("margin", -1.5, "Discounts on open orders")], reacts=["competitors"], facts_=sha("price.us_vs_local", "pipe.keelson_losses"), chain="customers demand a discount"),
        rule("u_protect_ask", ALL(T(1), AG("competitors", "poach")), "price_protection", "Four customers ask for price protection in writing",
             "Rivals are quoting us. Put the price lock in writing.", "With a rival at the door, a written price lock is cheap insurance.",
             [fxe("renewals", -1, "Renewal anxiety")], reacts=["competitors"], facts_=sha("orders.pp_count", "orders.pp_value", "evt.pp_request", "pp.december_value"), chain="customers want a price lock"),
        rule("u_thanks", ANY(PPG), "hold", "The protected four stay with Vireon", "Thank you. We'll remember at renewal.", "Their price is locked and their supply is on track.",
             [], reacts=[], facts_=sha("orders.pp_value", "pp.service_value_total"), chain="protected customers stay"),
        rule("u_wait", ALL({"roundAtLeast": 2}, LAST("operations", "delay_shipments")), "delay_orders", "Customers hold new orders until the late separators ship",
             "Ship what we ordered first. Then we talk.", "Supply security comes first; waiting costs them nothing.",
             [fxe("winrate", -1.5)], facts_=sha("brno.hours_needed_total", "evt.tallgrass_8wk"), chain="customers delay orders"),
        rule("u_ask", T(1), "price_protection", "Four of the eleven open-order customers want price protection",
             "We ordered at one price. We want it in writing.", "Locking the price lowers their total cost and the risk of a surprise.",
             [fxe("renewals", -1, "Renewal anxiety")], facts_=sha("orders.pp_count", "orders.pp_value", "evt.pp_request", "pp.december_value"), chain="customers want a price lock"),
    ]
    customers = {
        "id": "customers", "category": "customers", "name": "The %d price-protection customers & the service accounts" % F["orders.pp_count"], "short": "Protected customers & service accounts",
        "objective": "Lowest total cost and supply security: Brindlemoor, Rushholt and two Juniper Reach contracts renew in Dec, Jun, Sep.",
        "cares": [{"meter": "brno", "weight": 0.4, "wants": "up"}, {"meter": "margin", "weight": 0.35, "wants": "down"}, {"meter": "renewals", "weight": 0.25, "wants": "up"}],
        "private": {"facts": sha("orders.pp_count", "orders.pp_value", "pp.C0006", "pp.C0017", "pp.C0045", "pp.C0059", "pp.service_value_total", "evt.pp_request", "ren.q3_lapsed_names", "ren.discount_lapse_rate", "us.pump_surcharge_pct", "price.us_vs_local", "brno.hours_needed_total"),
                    "notes": ["You know which rival quotes you have, and when your service contracts renew.", "Three of 19 contracts that asked for a discount last quarter let their contract lapse."]},
        "levers": [
            lever("price_protection", "price_protection", "Ask for price protection", "Ask in writing for the ordered price.", [("renewals", -3, 0)]),
            lever("discount_demand", "discount_demand", "Demand a discount", "Show a rival quote and ask for less.", [("margin", -3, 0), ("renewals", -3, 0)]),
            lever("switch", "switch", "Switch supplier", "Let the service contract lapse.", [("renewals", -10, 0), ("winrate", -3, 0)]),
            lever("follow_leader", "follow_leader", "Follow the leader", "Copy the first customer to walk.", [("renewals", -8, 0), ("winrate", -2, 0)]),
            lever("delay_orders", "delay_orders", "Delay orders", "Wait until the tariff or the delivery is clear.", [("winrate", -3, 0)]),
        ],
        "rules": cust_rules,
    }

    # ---- 4. Employees
    employees = {
        "id": "employees", "category": "employees", "name": "Brno separator fitters & the Singapore team", "short": "Brno fitters & Singapore team",
        "objective": "Job security, fair pay and a manageable workload: two fitters have left Brno; the 27-person Singapore team wants a real commission plan.",
        "cares": [{"meter": "alignment", "weight": 0.35, "wants": "up"}, {"meter": "brno", "weight": 0.25, "wants": "up"}, {"meter": "sea", "weight": 0.25, "wants": "up"}, {"meter": "budget", "weight": 0.15, "wants": "up"}],
        "private": {"facts": sha("evt.fitters_resign", "hc.brno_sep_fitters", "hc.singapore_latest", "hc.singapore_low", "hc.singapore_hires_2026", "inc.sea_new_hires", "inc.sea_quotas", "brno.plan_overtime", "brno.max_overtime", "brno.full_fitters_us", "brno.hours_per_fitter"),
                    "notes": ["Brno ran at %d fitters on US orders against %d when fully staffed." % (F["brno.plan_fitters_us"], F["brno.full_fitters_us"]), "Singapore fell to %d people in 2025 and hired %d in 2026." % (F["hc.singapore_low"], F["hc.singapore_hires_2026"])]},
        "levers": [
            lever("resign", "resign", "Key people resign", "Take their skills elsewhere.", [("brno", -60, 0), ("sea", -6, 0)]),
            lever("move_teams", "move_teams", "Move to other teams", "Leave US-order work for something safer.", [("brno", -40, 0)]),
            lever("slow_down", "slow_down", "Slow down", "Refuse overtime, or hold back hiring.", [("brno", -40, 0), ("sea", -6, 0)]),
            lever("rumours", "rumours", "Leak rumours", "Tell the press and each other what they fear.", [("alignment", -10, 0)]),
            lever("refuse_relocation", "refuse_relocation", "Refuse relocation", "Say no to moving for the plan.", [("sea", -6, 0), ("brno", -20, 0)]),
        ],
        "rules": [
            rule("e_resign", ALL({"roundAtLeast": 3}, BRNO_SHORT, NOT(FIX)), "resign", "A third Brno separator fitter resigns",
                 "I have an offer, and a schedule with weekends off.", "Leaving protects their pay and workload; the skills leave with them.",
                 [fxe("brno", -40, "Skills walk out")], facts_=sha("evt.fitters_resign", "hc.brno_sep_fitters", "brno.hours_per_fitter"), chain="key fitter resigns"),
            rule("e_rumour", AG("customers", ["switch", "discount_demand"]), "rumours", "Rumour: lapsed contracts mean layoffs",
                 "Have you heard what the lost contracts mean for us?", "Rumours push management to say what happens to jobs.",
                 [fxe("alignment", -5, "Morale slips")], reacts=["customers"], facts_=sha("ren.q3_lapsed_names"), chain="rumours spread"),
            rule("e_sg_slow", ALL(T(2), SEA_OR_SPLIT, NOT(INC)), "slow_down", "Singapore hiring stalls: new hires get no commission",
                 "No commission for six months. Good candidates take other offers.", "Hiring into a six-month commission gap costs candidates their pay.",
                 [fxe("sea", -4, "Hiring runs slow")], facts_=sha("inc.sea_new_hires", "inc.sea_quotas", "budget.line1", "hc.singapore_hires_2026"), chain="Singapore hiring slows"),
            rule("e_brno_fix", ALL(T(1), FIX), "slow_down", "Temps arrive; the fitters accept them, but not extra overtime",
                 "Fine, the temps help. We still stop at 16 hours.", "Overtime has a limit; the temps shorten the gap without breaking it.", [fxe("brno", -4, "Overtime stays capped")],
                 facts_=sha("brno.plan_overtime", "brno.max_overtime"), chain="fitters hold at 16 h"),
            rule("e_brno", T(1), "slow_down", "Brno fitters refuse more overtime; two have already left",
                 "We are at the limit. No more overtime.", "The plan overtime (16 h) ends; the remaining fitters protect their workload.",
                 [fxe("brno", -8, "Overtime ends")], facts_=sha("evt.fitters_resign", "brno.plan_overtime", "brno.plan_fitters_us", "brno.max_overtime"), chain="fitters stop overtime"),
            rule("e_quiet", {"roundAtLeast": 1}, "hold", "Teams keep working; no new complaint", "We are watching how this plays out.", "Nothing this round changes their pay or workload.", [], reacts=[], facts_=[], chain="teams wait"),
        ],
    }

    # ---- 5. Sales teams
    hr_demand = r2(margin(d_q3, 1, comm=c0 + R["HR_DEMAND_COMMISSION_PTS"] / 100) - margin(d_q3, 1))
    sales = {
        "id": "sales", "category": "sales", "name": "Sales teams & Harbor Ridge", "short": "Sales teams & Harbor Ridge",
        "objective": "Maximise their own bonus under the 2027 plan: %d%% on US bookings, a %gx accelerator in North America only, flat SEA quotas." % (F["inc.sales_bonus_us_weight"], F["inc.accelerator_x"]),
        "cares": [{"meter": "winrate", "weight": 0.5, "wants": "up"}, {"meter": "alignment", "weight": 0.25, "wants": "up"}, {"meter": "sea", "weight": 0.15, "wants": "up"}, {"meter": "budget", "weight": 0.1, "wants": "up"}],
        "private": {"facts": sha("inc.sales_bonus", "inc.sales_bonus_us_weight", "inc.us_entry_bonus", "inc.accelerator", "inc.sea_quotas", "inc.sea_new_hires", "inc.lti", "inc.hr_rebate", "inc.review", "hr.rebate_pct", "hr.latest_q_growth", "co.hr_commission_pct", "rev.us_share_pct"),
                    "notes": ["Plan changes only in the December review, at the start of a fiscal year.", "Harbor Ridge's 3% rebate is paid from the growth budget; with US volume falling it is mostly zero."]},
        "levers": [
            lever("discount", "discount", "Discount to hit volume", "Give price away to close deals.", [("margin", -4, 0), ("winrate", 0, 4)]),
            lever("chase_market", "chase_market", "Chase the market that pays best", "Spend the time where the plan pays.", [("sea", -6, 4), ("alignment", -15, 0), ("winrate", -1, 3)]),
            lever("ignore_market", "ignore_market", "Ignore the market that does not pay", "Leave the flat-quota market alone.", [("sea", -8, 0), ("alignment", -8, 0)]),
            lever("sandbag", "sandbag", "Sandbag the forecast", "Keep the forecast low to protect the bonus.", [("winrate", -2, 0), ("alignment", -4, 0)]),
            lever("demand_terms", "discount", "Harbor Ridge asks for better terms", "More commission, or the line goes to a rival.", [("margin", -3.5, 0), ("winrate", 0, 2)]),
        ],
        "rules": [
            rule("s_deal_chase", ALL(T(3), SEA, NOT(INC), DEAL), "chase_market", "Tariffs ending: the best sellers go back to the US",
                 "Tariffs ending. My best people go back to the US.", "The bonus is %d%% on US bookings and the accelerator pays only in North America." % F["inc.sales_bonus_us_weight"],
                 [fxe("alignment", -R["SALES_PIVOT_PENALTY"], "Sales pivots to the US"), fxe("sea", -4), fxe("winrate", 2)], facts_=sha("inc.sales_bonus_us_weight", "inc.accelerator", "inc.lti"), chain="sales pivot to the US"),
            rule("s_hr", ALL(T(3), SEA, DEAL, NOT({"played": "hr_reneg"})), "demand_terms", "Harbor Ridge asks +%d points commission" % R["HR_DEMAND_COMMISSION_PTS"],
                 "Tariffs are ending and you are not investing here. More commission, or Tallgrass's line.", "Harbor Ridge carries rivals too; Vireon's focus on Asia is its leverage.",
                 [fxe("margin", hr_demand, "Commission +%d pts" % R["HR_DEMAND_COMMISSION_PTS"])], facts_=sha("co.hr_commission_pct", "pipe.tallgrass_losses", "inc.hr_rebate"), chain="Harbor Ridge asks more"),
            rule("s_disc_cust", ALL(AG("customers", "discount_demand"), NOT(INC)), "discount", "Sales give the discount to close the deal",
                 "A customer asked. A bigger discount closes it.", "Volume pays their bonus; margin does not.",
                 [fxe("margin", -2.5, "Discount on open deals"), fxe("winrate", 2)], reacts=["customers"], facts_=sha("inc.sales_bonus", "inc.sales_bonus_us_weight"), chain="sales discount"),
            rule("s_disc_comp", ALL(AG("competitors", ["undercut", "match"]), NOT(INC)), "discount", "Sales discount to meet the rival's price",
                 "Keelson is cheaper. I need room to close.", "Losing on price costs bonus; a discount protects it.",
                 [fxe("margin", -2.5, "Discount to meet the rival"), fxe("winrate", 2)], reacts=["competitors"], facts_=sha("price.us_vs_local", "inc.sales_bonus"), chain="sales discount"),
            rule("s_chase_sea", ALL(SEA, NOT(INC)), "chase_market", "Sales back Southeast Asia in words and sell in the US",
                 "I back SEA. My bonus is %d%% US." % F["inc.sales_bonus_us_weight"], "Bonus %d%% on US bookings; %gx accelerator only in North America; SEA hires earn no commission for %d months." % (F["inc.sales_bonus_us_weight"], F["inc.accelerator_x"], F["inc.sea_no_commission_months"]),
                 [fxe("sea", -5, "Time goes to the US"), fxe("winrate", 2)], facts_=sha("inc.sales_bonus", "inc.accelerator", "inc.sea_new_hires", "inc.lti"), chain="sales chase the US"),
            rule("s_chase_split", ALL(SPLIT, NOT(INC)), "chase_market", "Half and half? Sales' pay says US",
                 "Half and half? My pay says US.", "The Singapore half gets whatever time is left.", [fxe("sea", -3, "Time goes to the US"), fxe("winrate", 1)], facts_=sha("inc.sales_bonus", "inc.sea_new_hires"), chain="sales chase the US"),
            rule("s_paid", ALL(SEA_OR_SPLIT, INC), "chase_market", "Pay points at Southeast Asia now: sales go all in",
                 "Commission from day one. We can sell here.", "The rewritten plan pays for the spearhead; the best-paid market is now the chosen one.",
                 [fxe("sea", 4, "Sellers follow the new plan")], facts_=sha("inc.sales_bonus", "inc.review"), chain="sales follow the new plan"),
            rule("s_us", US, "chase_market", "Bonus, accelerator and LTI all point to the US",
                 "No argument from sales.", "Everything in the plan pays for US bookings.", [fxe("winrate", 2)], facts_=sha("inc.sales_bonus", "inc.accelerator", "inc.lti"), chain="sales back the US"),
            rule("s_quiet", {"roundAtLeast": 1}, "hold", "Sales keep selling as planned", "Same plan, same pipeline.", "Nothing in this round changes their bonus.", [], reacts=[], facts_=[], chain="sales wait"),
        ],
    }

    # ---- 6. Operations
    operations = {
        "id": "operations", "category": "operations", "name": "Brno plant, Tampere assembly & US service", "short": "Brno, Tampere & US service",
        "objective": "Protect plant capacity, service quality and delivery promises: Brno has %d h/week against %d needed; US field service is under a hiring freeze." % (F["brno.latest_actual_hours"], F["brno.required_per_week"]),
        "cares": [{"meter": "brno", "weight": 0.5, "wants": "up"}, {"meter": "renewals", "weight": 0.3, "wants": "up"}, {"meter": "budget", "weight": 0.2, "wants": "up"}],
        "private": {"facts": sha("brno.latest_actual_hours", "brno.recorded_reading", "brno.record_status", "brno.hours_needed_total", "brno.required_per_week", "brno.weeks_to_last_ship", "brno.gap_per_week", "orders.count", "hc.tampere_latest", "hc.us_service_latest", "evt.hiring_freeze", "hc.brno_sep_fitters"),
                    "notes": ["The 11 open US orders need %d hours before end of March; Brno gives %d a week for %.1f weeks." % (F["brno.hours_needed_total"], F["brno.latest_actual_hours"], F["brno.weeks_to_last_ship"]), "Tampere is the HQ and final-assembly plant; the %d US field engineers are under a hiring freeze." % F["hc.us_service_latest"]]},
        "levers": [
            lever("reallocate", "reallocate", "Re-allocate hours and engineers", "Move hours from Tampere and service to Brno.", [("brno", 0, 60), ("renewals", -4, 0)]),
            lever("refuse_load", "refuse_load", "Refuse new load", "Say no to volume that cannot be built.", [("winrate", -4, 0), ("sea", -3, 0)]),
            lever("delay_shipments", "delay_shipments", "Delay shipments", "Let the last orders ship late.", [("winrate", -4, 0), ("renewals", -2, 0)], sets={"slipped": True}),
            lever("cut_service", "cut_service", "Cut US service coverage", "Free engineers for the most urgent work.", [("renewals", -6, 0), ("budget", 0, 0.3)]),
        ],
        "rules": [
            rule("o_refuse", AG("sales", "discount"), "refuse_load", "Operations refuse the discounted volume",
                 "We can't build what sales just discounted.", "The plants are full; more volume at a lower price protects nobody's service.",
                 [fxe("winrate", -2, "Deals cannot be promised")], reacts=["sales"], facts_=sha("brno.required_per_week", "brno.latest_actual_hours"), chain="operations refuse load"),
            rule("o_slip_fix", ALL(T(1), FIX, AG("employees")), "delay_shipments", "One order slips even with the temps",
                 "Temps need %d weeks. One order will ship late." % R["ONBOARD_WEEKS"], "%s" % slip_text(slip_fix),
                 [fxe("winrate", -1, "One late order")], reacts=["employees"], facts_=sha("brno.hours_needed_total", "brno.weeks_to_last_ship", "evt.tallgrass_8wk"), chain="one order slips"),
            rule("o_slip", ALL(AG("employees"), BRNO_SHORT, NOT(FIX), NOT(ASM)), "delay_shipments", "Brno hours fall short: %d orders ship late" % len(slip_nofix),
                 "Record says %d. The weekly sheet says %d. The orders need %d." % (F["brno.recorded_reading"], actual, F["brno.required_per_week"]),
                 "%s" % slip_text(slip_nofix), [fxe("winrate", -2, "Late orders"), fxe("renewals", -1, "Service accounts wait")], reacts=["employees"],
                 facts_=sha("brno.latest_actual_hours", "brno.recorded_reading", "brno.record_status", "brno.hours_needed_total", "brno.required_per_week", "brno.days_since_reading"), chain="orders slip"),
            rule("o_partner", ASM, "reallocate", "A US partner takes the final assembly; Brno builds modules",
                 "The partner finishes; we build modules. That fits.", "Moving the tail to a partner protects the delivery promise.",
                 [fxe("brno", 15, "Hours moved to the partner")], facts_=sha("brno.hours_needed_total", "brno.threshold"), chain="hours moved to partner"),
            rule("o_service", ALL({"roundAtLeast": 2}, BRNO_SHORT), "cut_service", "US service coverage is cut to cover the Brno gap",
                 "Twenty-seven engineers, a hiring freeze, and a plant that needs help.", "Without Brno, Tampere or new hires, the only slack is US service.",
                 [fxe("renewals", -4, "Coverage cut")], reacts=["employees", "player"], facts_=sha("hc.us_service_latest", "evt.hiring_freeze", "brno.gap_per_week"), chain="US service cut"),
            rule("o_quiet", {"roundAtLeast": 1}, "hold", "Operations deliver as planned", "No new load, no new problem.", "Nothing this round changes their capacity.", [], reacts=[], facts_=sha("brno.latest_actual_hours"), chain="operations hold"),
        ],
    }
    sc["agents"] = [competitors, legislation, customers, employees, sales, operations]

    # ---------------------------------------------------------------- world rules (deterministic knock-ons)
    sc["worldRules"] = [
        {"id": "finance_tightens", "when": AG("sales", "discount"), "label": "Finance tightens approvals",
         "text": "Discounts now need the CFO's sign-off, so every deal takes longer.", "reactsTo": ["sales"],
         "effects": [fxe("winrate", -R["FINANCE_DRAG"], "Slower approvals")], "facts": ["asm.us-tariff", "orders.margin_10"]},
        {"id": "service_funding", "when": ANY(AG("operations", "cut_service"), {"meter": "renewals", "below": F["ren.red_line"] - 5}), "label": "Service slips, funding shrinks",
         "text": "Fewer renewals means less recurring revenue to fund the move.", "reactsTo": ["operations"],
         "effects": [fxe("budget", -R["SERVICE_DRAW"], "Shrinking service revenue")], "facts": ["ren.latest_rate"]},
    ]

    # ---------------------------------------------------------------- events (news at the start of a round)
    ev = [
        {"id": "brno_data", "name": "Weekly Brno data arrives", "round": 1, "phase": "start",
         "summary": "Actual: %d h/week, not %d." % (actual, F["brno.recorded_reading"]),
         "description": "The weekly sheet for %s shows %d US hours. The decision record still says: %s" % (nice_date(F["brno.latest_actual_week"]), actual, F["brno.record_status"]),
         "facts": ["brno.latest_actual_hours", "brno.record_status", "brno.days_since_reading"],
         "effects": [{"meter": "brno", "set": actual, "label": "Weekly actual replaces the record"}]},
    ]
    for n in (1, 2, 3):
        rr = ren[n]
        ev.append({"id": "renewals_%d" % n, "name": "%s service renewals fall due" % ("Dec–Mar" if n == 1 else ("Q2" if n == 2 else "Q3")), "round": n, "phase": "start",
                   "summary": "%d contracts due (EUR %.1fM a year); %d renew at list price." % (rr["N"], rr["V"] / 1e6, rr["N"] - rr["lap_l"]),
                   "description": "%d contracts renew this quarter, worth %s a year. At list price %d lapse (%g%% of those that asked for a discount lapsed last quarter); with a %d%% discount %d lapse." % (
                       rr["N"], eur(rr["V"]), rr["lap_l"], round(rate_list * 100, 1), R["RENEWAL_DISCOUNT_PCT"], rr["lap_d"]),
                   "facts": ["ren.window%d_due" % n, "ren.window%d_value" % n, "ren.discount_lapse_rate", "ren.pre_tariff_lapse_rate"],
                   "effects": [{"meter": "renewals", "set": rr["set_list"], "when": {"flag": "renewals", "is": "list"}, "label": "Quarter's renewals at list price"},
                               {"meter": "renewals", "set": rr["set_disc"], "when": REN_DISC, "label": "Quarter's renewals with the discount"},
                               {"meter": "budget", "delta": -rr["cost"], "when": REN_DISC, "label": "Discount cost"}]})
    sc["events"] = ev

    # ---------------------------------------------------------------- assumptions (tripwires)
    def dec_title(did):
        return fx["dec." + did]["label"].replace("Decision: ", "")
    sc["assumptions"] = [
        {"id": "us-tariff", "statement": fx["asm.us-tariff"]["label"].replace("Assumption: ", ""), "owner": owner("mikko"), "meter": "margin",
         "threshold": F["orders.margin_10"], "direction": "below", "decision": dec_title("hold-us-prices"), "recordedStatus": F["dec.hold-us-prices"],
         "facts": ["asm.us-tariff", "orders.margin_10", "dec.hold-us-prices"]},
        {"id": "brno-hours", "statement": fx["asm.brno-hours"]["label"].replace("Assumption: ", ""), "owner": owner("aino"), "meter": "brno",
         "threshold": F["brno.threshold"], "direction": "below", "decision": dec_title("brno-assembly"), "recordedStatus": F["brno.record_status"],
         "facts": ["asm.brno-hours", "brno.record_status", "brno.latest_actual_hours"]},
        {"id": "renewal-rate", "statement": fx["asm.renewal-rate"]["label"].replace("Assumption: ", ""), "owner": owner("oskari"), "meter": "renewals",
         "threshold": F["ren.threshold"], "direction": "below", "decision": dec_title("renew-service-contracts"), "recordedStatus": F["dec.renew-service-contracts"],
         "facts": ["asm.renewal-rate", "ren.latest_rate"]},
        {"id": "one-market-focus", "statement": fx["asm.one-market-focus"]["label"].replace("Assumption: ", ""), "owner": "", "meter": "alignment",
         "threshold": R["ALIGN_RED"], "direction": "below", "decision": dec_title("spearhead-southeast-asia"), "facts": ["asm.one-market-focus", "inc.sales_bonus"]},
        {"id": "budget-intact", "statement": "The full spearhead budget stays available for the plan (game assumption).", "owner": "", "meter": "budget",
         "threshold": tb - F["budget.smallest_line"], "direction": "below", "decision": dec_title("spearhead-southeast-asia"), "facts": ["budget.total", "budget.smallest_line"]},
        {"id": "duty-tripwire", "statement": "Revisit if the US duty rate on EU dosing pumps falls below %g%%." % F["duty.threshold"], "owner": "", "signal": "duty",
         "threshold": F["duty.threshold"], "direction": "below", "decision": dec_title("spearhead-southeast-asia"), "recordedStatus": F["dec.spearhead-southeast-asia"], "facts": ["duty.threshold", "asm.us-tariffs-stay-high", "inst.us-duty-rate.not_holding"],
         "better": "Revisit when a US–EU tariff deal is announced, or when the duty falls below %g%% (the instrument's own 'not holding' line). A deal returns the duty to %g%%, which is never below %g%%." % (F["inst.us-duty-rate.not_holding"], d5, F["duty.threshold"])},
        {"id": "prob-tripwire", "statement": "Revisit if the probability that US tariffs end within 12 months rises above %g%%." % F["prob.threshold"], "owner": "", "signal": "prob",
         "threshold": F["prob.threshold"], "direction": "above", "decision": dec_title("spearhead-southeast-asia"), "facts": ["prob.threshold", "prob.latest", "inst.tariffs-end-probability.weakened"],
         "better": "Revisit above %g%% (the instrument's 'weakened' line). In the game the market prices an announced deal at %d%%, under the %g%% trigger." % (F["inst.tariffs-end-probability.weakened"], R["DEAL_PROB_ANNOUNCED"], F["prob.threshold"])},
        {"id": "lop-tripwire", "statement": "Revisit if the share of US deals lost on price falls below %g%%." % F["lop.threshold"], "owner": "", "signal": "lop",
         "threshold": F["lop.threshold"], "direction": "below", "decision": dec_title("spearhead-southeast-asia"), "facts": ["lop.threshold", "lop.t12_latest", "lop.month_latest", "inst.lost-on-price.not_holding"],
         "better": "Revisit below %g%% (the instrument's own 'not holding' line) on a 3-month average: the 12-month figure still reads %.1f%% two months after the duty falls." % (F["inst.lost-on-price.not_holding"], lop_q3)},
    ]

    # ---------------------------------------------------------------- summary content
    sc["insights"] = [
        {"when": {"meter": "alignment", "below": R["ALIGN_RED"]}, "priority": 5, "title": "The incentive plan pays sales to chase the US",
         "line": "Alignment ended in the red.", "detail": "Bonus %d%% on US bookings; %gx accelerator only in North America; SEA hires get no commission for %d months; the LTI ignores SEA. The plan only changes in the December review." % (F["inc.sales_bonus_us_weight"], F["inc.accelerator_x"], F["inc.sea_no_commission_months"]),
         "facts": ["inc.sales_bonus", "inc.accelerator", "inc.sea_new_hires", "inc.lti", "inc.review"]},
        {"when": {"alerted": "brno-hours"}, "priority": 4, "title": "Brno was below its tripwire while the record said \"Armed\"",
         "line": "%d h/week actual vs %d on the record." % (actual, F["brno.recorded_reading"]),
         "detail": "Below %d for %d weeks; instrument last read %d days ago; the open orders need %d h/week." % (F["brno.threshold"], F["brno.weeks_below"], F["brno.days_since_reading"], F["brno.required_per_week"]),
         "facts": ["brno.latest_actual_hours", "brno.recorded_reading", "brno.record_status", "brno.days_since_reading"]},
        {"when": ALL({"agentEver": "customers", "lever": "switch"}), "priority": 3, "title": "The surcharge cost service contracts",
         "line": "The customers who asked for protection let contracts lapse.", "detail": "Up to %s a year of service value: %s." % (eur(F["pp.service_value_total"]), "; ".join("%s %s" % (ppname(c), nice_date(F["pp." + c])) for c in ("C0006", "C0017", "C0045", "C0059"))),
         "facts": ["pp.C0006", "pp.C0017", "pp.C0045", "pp.C0059", "evt.pp_request"]},
        {"when": DEAL, "priority": 2, "title": "The tariff deal beat the proposal's tripwires",
         "line": "Duty %.1f%%, probability %d%%, lost on price %.1f%%: none fired." % (d5, R["DEAL_PROB_Q3"], lop_q3),
         "detail": "Tripwires: duty below %g%%, probability above %g%%, lost on price below %g%%. A deal back to %g%% never takes the duty below %g%%." % (F["duty.threshold"], F["prob.threshold"], F["lop.threshold"], d5, F["duty.threshold"]),
         "facts": ["duty.threshold", "prob.threshold", "lop.threshold", "tariff.sep_previous"]},
        {"when": SEA, "priority": 1, "title": "Faster growth, fewer euros",
         "line": "The US adds %gx more euros a year." % F["mkt.abs_growth_ratio"], "detail": "SEA grows %g%% a year (EUR %.1fM), the US %g%% (EUR %.1fM); Vireon's US share slides (%s%%)." % (F["mkt.sea_growth_pct"], F["mkt.sea_abs_growth"], F["mkt.us_growth_pct"], F["mkt.us_abs_growth"], F["mkt.us_share_trend"]),
         "facts": ["mkt.abs_growth_ratio", "mkt.us_share_trend", "mkt.sea_share_trend"]},
    ]
    sc["decisionPoints"] = [
        {"when": "December 2026", "what": "Incentive plan review: the only window to change 2027 pay.", "facts": ["inc.review"]},
        {"when": "Before %s" % nice_date(F["pp.C0006"]), "what": "Tariff response and price protection: Brindlemoor renews %s, Rushholt %s." % (nice_date(F["pp.C0006"]), nice_date(F["pp.C0017"])), "facts": ["pp.C0006", "pp.C0017", "dec.hold-us-prices"]},
        {"when": "Now", "what": "Brno staffing (%d needed vs %d actual); correct the \"Armed\" record." % (F["brno.required_per_week"], actual), "facts": ["brno.required_per_week", "brno.record_status"]},
        {"when": "Before committing the EUR %gM" % tb, "what": "Name owners for the %d spearhead assumptions; add a tripwire on a deal announcement." % F["asm.unowned_count"], "facts": ["asm.unowned_count", "prob.threshold"]},
    ]
    # ---------------------------------------------------------------- opening briefing (shown before round 1)
    # The situation in four points, the proposal, and the decisions already in force with their tripwire status
    # (decisions.csv). Tripwires already breached at the start are added by the game itself.
    def dec_status(did):
        head, _, rest = F["dec." + did].partition(": ")
        return head, re.sub(r"\d{4}-\d{2}-\d{2}", lambda m: nice_date(m.group(0)), rest)

    def dec_owner(did):
        m = re.search(r"Owner: ([^.]+)\.", fx["dec." + did]["note"] or "")
        name = m.group(1) if m else ""
        if name.startswith("Demo presenter"):
            return "Sales director"
        p = next((x for x in facts if x["id"].startswith("person.") and x["label"] == name), None)
        if p is None:
            return name
        return "Sales director" if p["id"] == "person.presenter" else "%s (%s)" % (name, p["value"])

    tariff_from = re.search(r"\d{4}-\d{2}-\d{2}", fx["tariff.sep_current"]["label"]).group(0)
    brief_decs = []
    for did, tone in (("hold-us-prices", "fired"), ("renew-service-contracts", "fired"), ("brno-assembly", "stale"), ("spearhead-southeast-asia", "proposed")):
        head, rest = dec_status(did)
        if did == "brno-assembly":
            head, rest = "Armed, but stale", "Last reading %d h/week, %d days ago; the weekly sheet says %d." % (F["brno.recorded_reading"], F["brno.days_since_reading"], actual)
        if did == "spearhead-southeast-asia":
            n_un = F["asm.unowned_count"]
            head, rest = "Proposed", "Tripwire armed (duty %s). %s" % (rest.split(" on ")[0], "None of its 3 assumptions has an owner." if n_un == 3 else "%d of its 3 assumptions have no owner." % n_un)
        brief_decs.append({"title": dec_title(did), "owner": dec_owner(did), "statusLabel": head, "status": rest, "tone": tone, "facts": ["dec." + did]})
    sc["briefing"] = {
        "title": "The situation in four points",
        "asOf": "Case date %s" % nice_date(F["case.today"]),
        "points": [
            "The US tariff on EU separators rose from %g%% to %g%% on %s. If list prices hold, the US separator margin falls from %g%% to %g%%." % (d5, d15, nice_date(tariff_from), F["orders.margin_5"], F["orders.margin_15"]),
            "%d US separator orders worth EUR %.1fM ship before the end of March; %d of those customers ask for price protection." % (F["orders.count"], F["orders.total_list"] / 1e6, F["orders.pp_count"]),
            "Shipping them on time needs %d Brno assembly hours a week; the latest week gave %d, and two separator fitters leave in November." % (F["brno.required_per_week"], actual),
            "US service renewals fell to %d%% last quarter, below the %g%% the June decision assumed." % (round(F["ren.latest_rate"]), F["ren.threshold"]),
        ],
        "proposal": "The sales director proposes putting the whole EUR %gM 2027 spearhead budget into Southeast Asia, where the dosing-pump market grows %.1f%% a year, and not making the US the spearhead this year." % (tb, F["mkt.sea_growth_pct"]),
        "decisions": brief_decs,
        "facts": ["case.today", "tariff.sep_current", "orders.margin_5", "orders.margin_15", "orders.count", "orders.total_list", "orders.pp_count", "brno.required_per_week", "brno.latest_actual_hours", "evt.fitters_resign", "ren.latest_rate", "ren.threshold", "mkt.sea_growth_pct"],
    }
    sc["scoring"] = {"weights": {m["id"]: 1 for m in sc["meters"]}}

    # ---------------------------------------------------------------- worlds the board summary compares
    # The game is played in the first world. The summary re-runs every path in the others, so a ranking that
    # depends on the tariff deal shows up as such.
    sc["worlds"] = [
        {"id": "deal", "label": "Tariff deal announced in Q2", "flags": {},
         "note": "As played: a US-EU deal is announced in Q2 and the duty falls back to %g%% from %s." % (d5, nice_date(R["DEAL_EFFECTIVE"]))},
        {"id": "nodeal", "label": "No tariff deal in 2027", "flags": {"world": "nodeal"},
         "note": "The prediction market gave a deal within 12 months %d%% on the case date (high in 2026: %d%%)." % (F["prob.latest"], F["prob.max_2026"])},
    ]

    # ---------------------------------------------------------------- euros: rough annual run-rate per meter unit
    sc["money"] = {
        "note": "Rough annual run-rates at last year's volumes, from the case data. Not a forecast.",
        "meters": {
            "margin": {"eurPerUnit": F["rev.us_separators_12m"] * 1e6 / 100, "per": "percentage point of US separator margin",
                       "basis": "US separator net revenue EUR %.1fM over the last 12 months" % F["rev.us_separators_12m"], "facts": ["rev.us_separators_12m"]},
            "winrate": {"eurPerUnit": F["pipe.closed_12m"] / 100 * F["pipe.avg_deal_12m"], "per": "point of US win rate (list value of deals)",
                        "basis": "%d closed US deals a year at EUR %.0fk on average" % (F["pipe.closed_12m"], F["pipe.avg_deal_12m"] / 1e3), "facts": ["pipe.closed_12m", "pipe.avg_deal_12m"]},
            "renewals": {"eurPerUnit": ren[3]["V"] / 100, "per": "point of Q3 service renewals (annual service value)",
                         "basis": "EUR %.1fM a year of service contracts due in Q3 2027" % (ren[3]["V"] / 1e6), "facts": ["ren.window3_value"]},
            "budget": {"eurPerUnit": 1e6, "per": "EUR M of growth budget", "basis": "The budget meter is already in EUR M", "facts": ["budget.total"]},
        },
    }

    # ---------------------------------------------------------------- decision record (Atenos schema: decisions / assumptions / instruments)
    owners = {"decision": owner("elina"), "pricing": owner("jonas"), "operations": owner("aino"), "service": owner("oskari"),
              "people": owner("elina"), "partner": owner("jonas"), "growth": owner("elina")}
    for d_ in sc["decisions"]:
        for o in d_["options"]:
            o.setdefault("owner", owners.get(o["category"], ""))
            o.setdefault("impact", "high" if o["category"] == "decision" else "medium")
            o.setdefault("reversibility", "partly reversible" if o["id"] in ("incentives", "budget_sea_pay", "us_assembly") else "reversible")
    inst_rows = []
    for sig, iid, asm_id in (("duty", "us-duty-rate", "duty-tripwire"), ("prob", "tariffs-end-probability", "prob-tripwire"), ("lop", "lost-on-price", "lop-tripwire")):
        row = fx["inst." + iid]["row"]
        a = next(x for x in sc["assumptions"] if x["id"] == asm_id)
        inst_rows.append({"instrument_id": iid, "assumption_id": "us-tariffs-stay-high", "question": row["question"], "look_at": row["look_at"], "unit": row["unit"],
                          "cadence": row["cadence"], "holding": row["holding"], "weakened": row["weakened"], "not_holding": row["not_holding"],
                          "revisit_when": a["better"], "data_file": row["data_file"]})
    sc["ledger"] = {
        "decisionId": "spearhead-2027",
        "replacesDecision": dec_title("spearhead-southeast-asia"),
        "informationBasis": "Response Simulation rehearsal of the spearhead proposal against six agents, built from the Vireon case data (case date %s)." % F["case.today"],
        "newAssumptions": [
            {"assumption_id": "pay-follows-spearhead", "statement": "The 2027 incentive plan pays sales for the chosen spearhead market.", "owner": owner("elina"),
             "basis": "Rehearsal: with the current plan, %d of 6 pay components pull away from Southeast Asia and sales chase the US." % sum(1 for _, sc_, _ in comps if sc_["sea"] < 0)},
            {"assumption_id": "brno-ships-us-orders", "statement": "Brno gives %d assembly hours a week to US orders until the last open order ships." % F["brno.required_per_week"], "owner": owner("aino"),
             "basis": "Weekly sheet %d h/week against %d needed; %d orders ship late without a fix." % (actual, F["brno.required_per_week"], len(slip_nofix))},
            {"assumption_id": "protected-four-stay", "statement": "The %d customers who asked for price protection renew their service contracts." % F["orders.pp_count"], "owner": owner("oskari"),
             "basis": "EUR %.0fk a year of service renews in Dec, Dec, Jun and Sep; a surcharge without protection makes them lapse in the rehearsal." % (F["pp.service_value_total"] / 1e3)},
        ],
        "instruments": inst_rows,
    }

    # Facts travel with the scenario (source = CSV file).
    sc["facts"] = [{"id": x["id"], "label": x["label"], "value": x["value"], "unit": x["unit"], "source": x["source_file"], "note": x["note"], "group": x["group"]} for x in facts]
    return sc, {"lop_q3": lop_q3, "slips": (len(slip_nofix), len(slip_fix)), "align": {b: (align(b, False), align(b, True)) for b in ("sea", "split", "us")},
                "tall_cut": tall_cut, "hr_demand": hr_demand, "fix_now": fix_now}
