#!/usr/bin/env python3
"""Build game/data/facts.json from the read-only Vireon CSVs in ../vireon-data/.

Every number the game shows comes either from a fact produced here or from a
documented game rule in game/vireon_scenario.py. This script only reads the CSVs
(standard library only) and never writes outside game/data/.

Run:  python3 game/build_facts.py
"""
import csv
import json
import os
import re
import statistics
import sys
from collections import Counter, defaultdict
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.normpath(os.path.join(HERE, "..", "vireon-data"))
OUT_DIR = os.path.join(HERE, "data")
OUT = os.path.join(OUT_DIR, "facts.json")

CASE_TODAY = date(2026, 11, 23)  # "Today in the case is 2026-11-23" (vireon-data/README.md)

facts = []
_ids = set()


def read(name):
    with open(os.path.join(DATA, name), newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def d(s):
    y, m, dd = (int(x) for x in s[:10].split("-"))
    return date(y, m, dd)


def num(s):
    return float(s) if s not in (None, "") else None


def add(id, label, value, unit, source_file, note="", group="Other"):
    if id in _ids:
        raise ValueError("duplicate fact id " + id)
    _ids.add(id)
    if isinstance(value, float):
        value = round(value, 4)
    facts.append(dict(id=id, label=label, value=value, unit=unit,
                      source_file=source_file, note=note, group=group))
    return value


def first_number(text):
    m = re.search(r"-?\d+(?:\.\d+)?", text or "")
    return float(m.group(0)) if m else None


# ---------------------------------------------------------------- company
G = "Company and proposal"
add("case.today", "Today in the case", CASE_TODAY.isoformat(), "date", "README.md",
    "vireon-data/README.md: \"Today in the case is 2026-11-23.\"", G)
profile = {r["item"]: r["value"] for r in read("company_profile.csv")}
add("co.revenue", "Group revenue", profile["Revenue"], "", "company_profile.csv", group=G)
commission_pct = first_number(re.search(r"(\d+)% distributor commission",
                                        profile["Harbor Ridge commercial model"]).group(0))
add("co.hr_commission_pct", "Harbor Ridge commission on US list value", commission_pct, "%",
    "company_profile.csv", "Vireon invoices US customers delivered duty paid at list price.", G)
budget_rows = read("spearhead_budget.csv")
budget_total = add("budget.total", "2027 spearhead market budget",
                   num([r for r in budget_rows if r["use"] == "Total"][0]["eur_m"]), "EUR M",
                   "spearhead_budget.csv", group=G)
lines = [r for r in budget_rows if r["use"] != "Total"]
for i, r in enumerate(lines):
    add("budget.line%d" % (i + 1), "Spearhead budget line: " + r["use"], num(r["eur_m"]), "EUR M",
        "spearhead_budget.csv", group=G)
lines_sorted = sorted(num(r["eur_m"]) for r in lines)
add("budget.smallest_line", "Smallest spearhead budget line", lines_sorted[0], "EUR M",
    "spearhead_budget.csv", "Application engineering for local water utilities.", G)
add("budget.two_smallest_lines", "Two smallest spearhead budget lines together",
    lines_sorted[0] + lines_sorted[1], "EUR M", "spearhead_budget.csv",
    "Application engineering + marketing and trade fairs.", G)

# ---------------------------------------------------------------- people
G = "Decisions, assumptions, tripwires"
people = read("people.csv")
for p in people:
    add("person." + p["person_id"], p["name"], p["role"], "", "people.csv",
        "Owns: " + (p["owns_in_demo"] or "nothing recorded"), G)

# ---------------------------------------------------------------- decisions & assumptions
for r in read("decisions.csv"):
    add("dec." + r["decision_id"], "Decision: " + r["title"], r["tripwire_status_2026_11_23"], "",
        "decisions.csv",
        "Tripwire: %s Owner: %s. Status: %s (%s)." % (r["tripwire"], r["owner"], r["status"], r["decided_on"]),
        G)
unowned = 0
for r in read("assumptions.csv"):
    owner = r["owner"] or "NO OWNER RECORDED"
    if not r["owner"]:
        unowned += 1
    add("asm." + r["assumption_id"], "Assumption: " + r["statement"],
        r["latest_status"] or "no status recorded", "", "assumptions.csv",
        "Behind decision %s. Owner: %s." % (r["decision_id"], owner), G)
add("asm.unowned_count", "Spearhead assumptions with no owner", unowned, "of 3", "assumptions.csv",
    "All three assumptions behind the Southeast Asia proposal have an empty owner field.", G)

instruments = {r["instrument_id"]: r for r in read("instruments.csv")}
for iid, r in instruments.items():
    add("inst." + iid, "Instrument: " + r["question"], first_number(r["revisit_when"]), r["unit"],
        "instruments.csv",
        "Revisit when: %s. Holding: %s; weakened: %s; not holding: %s. Cadence: %s." % (
            r["revisit_when"], r["holding"], r["weakened"], r["not_holding"], r["cadence"]), G)
    facts[-1]["row"] = dict(r)
    # The instrument's own bands: where "holding" ends (weakened starts) and where "not holding" starts.
    worsens = "below" if r["not_holding"].strip().lower().startswith("below") else "above"
    add("inst.%s.weakened" % iid, "Instrument band, weakened from: " + r["question"], first_number(r["holding"]), r["unit"],
        "instruments.csv", "Holding: %s; weakened: %s." % (r["holding"], r["weakened"]), G)
    facts[-1]["worsens"] = worsens
    add("inst.%s.not_holding" % iid, "Instrument band, not holding from: " + r["question"], first_number(r["not_holding"]), r["unit"],
        "instruments.csv", "Not holding: %s." % r["not_holding"], G)
    facts[-1]["worsens"] = worsens
readings = read("instrument_readings.csv")
latest_reading = {}
for r in readings:
    if r["instrument_id"] not in latest_reading or r["read_at"] > latest_reading[r["instrument_id"]]["read_at"]:
        latest_reading[r["instrument_id"]] = r
for iid, r in latest_reading.items():
    add("read." + iid, "Last recorded reading: " + instruments[iid]["question"], num(r["value"]),
        instruments[iid]["unit"], "instrument_readings.csv",
        "Read %s, outcome '%s'. %s" % (r["read_at"], r["outcome"], r["rationale"]), G)

# ---------------------------------------------------------------- Brno audit
G = "Brno capacity"
brno = read("brno_assembly_hours_weekly.csv")
brno_threshold = first_number(instruments["brno-assembly-hours"]["revisit_when"])
add("brno.threshold", "Brno tripwire: US assembly hours a week", brno_threshold, "h/week",
    "instruments.csv", "Decision brno-assembly: revisit when below 400 hours a week.", G)
add("brno.red_line", "Brno 'not holding' level", first_number(instruments["brno-assembly-hours"]["not_holding"]),
    "h/week", "instruments.csv", "Instrument band: below 300 = not holding.", G)
actual = [r for r in brno if r["basis"] == "actual"]
plan = [r for r in brno if r["basis"] == "plan"]
last = actual[-1]
add("brno.latest_actual_hours", "Brno US assembly hours, latest actual week", num(last["assembly_hours_us_orders"]),
    "h/week", "brno_assembly_hours_weekly.csv", "Week of %s, %s fitters on US orders." % (
        last["week_start"], last["fitters_on_us_orders"]), G)
add("brno.latest_actual_week", "Latest actual Brno week", last["week_start"], "date",
    "brno_assembly_hours_weekly.csv", group=G)
if plan:
    p = plan[-1]
    add("brno.plan_hours", "Brno US assembly hours, staffing plan for the current week",
        num(p["assembly_hours_us_orders"]), "h/week", "brno_assembly_hours_weekly.csv",
        "Week of %s (plan): %s fitters on US orders, %s overtime hours, %s absence/training hours. %s" % (
            p["week_start"], p["fitters_on_us_orders"], p["overtime_hours_us"],
            p["absence_and_training_hours_us"], p["note"]), G)
    add("brno.plan_fitters_us", "Fitters on US orders (current-week plan)", int(p["fitters_on_us_orders"]),
        "fitters", "brno_assembly_hours_weekly.csv", group=G)
    add("brno.plan_overtime", "Overtime hours on US orders (current-week plan)", num(p["overtime_hours_us"]),
        "h/week", "brno_assembly_hours_weekly.csv", group=G)
    add("brno.plan_absence", "Absence and training hours on US orders (current-week plan)",
        num(p["absence_and_training_hours_us"]), "h/week", "brno_assembly_hours_weekly.csv", group=G)
# hours per fitter from the fully-staffed reading week (480 h, 12 fitters, no overtime or absence)
full = [r for r in brno if num(r["assembly_hours_us_orders"]) == 480 and num(r["overtime_hours_us"]) == 0
        and num(r["absence_and_training_hours_us"]) == 0][0]
hpf = num(full["assembly_hours_us_orders"]) / int(full["fitters_on_us_orders"])
add("brno.hours_per_fitter", "Assembly hours per US fitter per week (fully staffed)", hpf, "h/week",
    "brno_assembly_hours_weekly.csv", "Week of %s: %s h from %s fitters, no overtime or absence." % (
        full["week_start"], full["assembly_hours_us_orders"], full["fitters_on_us_orders"]), G)
add("brno.full_staffed_hours", "Brno US assembly hours when fully staffed", num(full["assembly_hours_us_orders"]),
    "h/week", "brno_assembly_hours_weekly.csv", "Week of %s (the 480 reading)." % full["week_start"], G)
add("brno.full_fitters_us", "Fitters on US orders when fully staffed", int(full["fitters_on_us_orders"]),
    "fitters", "brno_assembly_hours_weekly.csv", group=G)
add("brno.max_overtime", "Highest weekly overtime on US orders so far",
    max(num(r["overtime_hours_us"]) for r in brno), "h/week", "brno_assembly_hours_weekly.csv", group=G)
# current run of actual weeks below threshold
run = []
for r in reversed(actual):
    if num(r["assembly_hours_us_orders"]) < brno_threshold:
        run.append(r)
    else:
        break
run.reverse()
add("brno.weeks_below", "Actual weeks in a row below 400 US hours", len(run), "weeks",
    "brno_assembly_hours_weekly.csv",
    "Since week of %s; the current-week plan (%s h) is below 400 too." % (
        run[0]["week_start"] if run else "-", plan[-1]["assembly_hours_us_orders"] if plan else "-"), G)
add("brno.first_week_below", "First week below the 400-hour tripwire", run[0]["week_start"] if run else "", "date",
    "brno_assembly_hours_weekly.csv", group=G)
rec = latest_reading["brno-assembly-hours"]
add("brno.recorded_reading", "Brno reading on the decision record", num(rec["value"]), "h/week",
    "instrument_readings.csv", "Recorded %s as '%s'." % (rec["read_at"], rec["outcome"]), G)
days_since = (CASE_TODAY - d(rec["read_at"])).days
add("brno.days_since_reading", "Days since the Brno instrument was last read", days_since, "days",
    "instrument_readings.csv",
    "Cadence is '%s'; last read %s, case date %s." % (instruments["brno-assembly-hours"]["cadence"],
                                                      rec["read_at"], CASE_TODAY.isoformat()), G)
dec_brno = [r for r in read("decisions.csv") if r["decision_id"] == "brno-assembly"][0]
add("brno.record_status", "Decision record status for Brno tripwire", dec_brno["tripwire_status_2026_11_23"], "",
    "decisions.csv", "Still says Armed although the weekly data has been below 400 since %s." % (
        run[0]["week_start"] if run else "-"), G)

# hours needed for the open order book
orders = read("us_separator_orders_open.csv")
hours_needed = sum(num(o["assembly_hours_planned"]) for o in orders)
last_ship = max(d(o["planned_ship_date"]) for o in orders)
weeks = (last_ship - CASE_TODAY).days / 7.0
req = hours_needed / weeks
add("brno.hours_needed_total", "Assembly hours planned for the 11 open US orders", hours_needed, "hours",
    "us_separator_orders_open.csv",
    "Treats all planned hours as still ahead (upper bound: four orders are already in assembly).", G)
add("brno.weeks_to_last_ship", "Weeks from case date to last planned US ship date", round(weeks, 1), "weeks",
    "us_separator_orders_open.csv", "%s to %s." % (CASE_TODAY.isoformat(), last_ship.isoformat()), G)
add("brno.required_per_week", "US assembly hours a week needed to ship all 11 orders on time", round(req),
    "h/week", "us_separator_orders_open.csv",
    "%d h / %.1f weeks (upper bound, see hours_needed_total)." % (hours_needed, weeks), G)
sched_hours = sum(num(o["assembly_hours_planned"]) for o in orders if o["status"] == "scheduled")
add("brno.required_per_week_scheduled_only", "Hours a week needed for the 7 not-yet-started orders only",
    round(sched_hours / weeks), "h/week", "us_separator_orders_open.csv",
    "Lower bound: ignores the remaining work on the 4 orders already in assembly.", G)
add("brno.gap_per_week", "Gap: hours needed vs latest actual Brno US hours",
    round(req) - num(last["assembly_hours_us_orders"]), "h/week",
    "brno_assembly_hours_weekly.csv + us_separator_orders_open.csv", group=G)
add("brno.avg_hours_per_order", "Average planned assembly hours per US separator order",
    round(hours_needed / len(orders)), "hours", "us_separator_orders_open.csv", group=G)

# ---------------------------------------------------------------- US separator orders and margin
G = "US orders and margin"
tot = lambda k: sum(num(o[k]) for o in orders)
L, comm, net, cogs = tot("order_value_eur_list"), tot("distributor_commission_eur"), tot("net_revenue_eur"), tot(
    "cost_of_goods_ex_duty_eur")
d5, d15 = tot("duty_at_5pct_eur"), tot("duty_at_15pct_eur")
add("orders.count", "Open US separator orders shipping before end of March 2027", len(orders), "orders",
    "us_separator_orders_open.csv", group=G)
facts[-1]["rows"] = [dict(order_id=o["order_id"], customer_id=o["customer_id"], customer=o["customer_name"],
                          value=num(o["order_value_eur_list"]), hours=num(o["assembly_hours_planned"]),
                          ship=o["planned_ship_date"], status=o["status"], pp=o["price_protection_requested"] == "yes")
                     for o in orders]
add("orders.total_list", "Open US separator order value (list)", L, "EUR", "us_separator_orders_open.csv", group=G)
add("orders.commission_ratio", "Harbor Ridge commission as share of list (open orders)", comm / L, "ratio",
    "us_separator_orders_open.csv", group=G)
add("orders.cogs_ratio", "Cost of goods ex duty as share of list (open orders)", cogs / L, "ratio",
    "us_separator_orders_open.csv", group=G)
m5 = (net - cogs - d5) / net * 100
m15 = (net - cogs - d15) / net * 100
m10 = (net - cogs - (d5 + d15) / 2) / net * 100
add("orders.margin_5", "US separator margin at 5% duty (open orders)", round(m5, 1), "%",
    "us_separator_orders_open.csv", "Margin = (net revenue - cost of goods - duty) / net revenue.", G)
add("orders.margin_15", "US separator margin at 15% duty, list prices held", round(m15, 1), "%",
    "us_separator_orders_open.csv", "The tariff brief's 31% -> 18%.", G)
add("orders.margin_10", "US separator margin at 10% duty", round(m10, 1), "%", "us_separator_orders_open.csv",
    "The level the hold-prices decision was built to absorb ('tariff up to 10 percent').", G)
add("orders.duty_increase", "Extra duty on the open orders from 5% to 15%", d15 - d5, "EUR",
    "us_separator_orders_open.csv", group=G)
pp = [o for o in orders if o["price_protection_requested"] == "yes"]
add("orders.pp_count", "Open-order customers asking for price protection", len(pp), "customers",
    "us_separator_orders_open.csv", group=G)
add("orders.pp_value", "Order value of the price-protection customers", sum(num(o["order_value_eur_list"]) for o in pp),
    "EUR", "us_separator_orders_open.csv", group=G)
add("orders.pp_share", "Share of open order value asking for price protection",
    sum(num(o["order_value_eur_list"]) for o in pp) / L, "ratio", "us_separator_orders_open.csv", group=G)
hr = read("harbor_ridge_monthly.csv")
add("us.pump_surcharge_pct", "Current US surcharge on the pump price list", num(hr[-1]["surcharge_on_pump_list_pct"]),
    "%", "harbor_ridge_monthly.csv", "Separators carry no surcharge today.", G)

# ---------------------------------------------------------------- price-protection customers x renewals
G = "Price-protection customers"
customers = {c["customer_id"]: c for c in read("customers.csv")}
ren = read("us_service_contract_renewals.csv")
pp_total_service = 0
dec_value = 0
for o in pp:
    cid = o["customer_id"]
    c = customers[cid]
    rows = sorted([r for r in ren if r["customer_id"] == cid], key=lambda r: r["anniversary_date"])
    lastr = rows[-1]
    if lastr["outcome"] in ("not yet due", "in negotiation"):
        nxt = lastr["anniversary_date"]
    else:
        a = d(lastr["anniversary_date"])
        nxt = date(a.year + 1, a.month, a.day).isoformat()
    val = num(lastr["annual_value_eur"])
    pp_total_service += val
    if nxt.startswith("2026-12"):
        dec_value += val
    add("pp." + cid, c["name"], nxt, "next renewal",
        "us_separator_orders_open.csv + customers.csv + us_service_contract_renewals.csv",
        "Order %s EUR %s (ships %s). Customer since %s, %s, %s. Service contract %s worth EUR %s a year; "
        "renewal due %s." % (o["order_id"], format(int(num(o["order_value_eur_list"])), ","), o["planned_ship_date"],
                             c["customer_since"], c["segment"], c["us_state"], lastr["contract_id"],
                             format(int(val), ","), nxt), G)
    facts[-1]["service_value"] = val
    facts[-1]["order_value"] = num(o["order_value_eur_list"])
add("pp.service_value_total", "Annual service value of the 4 price-protection customers", pp_total_service, "EUR",
    "us_service_contract_renewals.csv", group=G)
add("pp.december_value", "Service value of price-protection customers renewing in December 2026", dec_value,
    "EUR", "us_service_contract_renewals.csv", group=G)

# ---------------------------------------------------------------- service renewals
G = "Service renewals"
rq = read("us_service_renewals_quarterly.csv")
complete = [r for r in rq if r["status"] == "complete"]
lc = complete[-1]
add("ren.latest_rate", "US service renewal rate, latest complete quarter", num(lc["renewal_rate_pct"]), "%",
    "us_service_renewals_quarterly.csv", "%s: %s of %s renewed at list price." % (
        lc["quarter"], lc["renewed_at_list_price"], lc["contracts_due"]), G)
add("ren.threshold", "Renewal tripwire", first_number(instruments["renewals"]["revisit_when"]), "%",
    "instruments.csv", "Revisit renewal pricing when fewer than 90% renew.", G)
add("ren.red_line", "Renewal 'not holding' level", first_number(instruments["renewals"]["not_holding"]), "%",
    "instruments.csv", group=G)
add("ren.prev_rate", "US service renewal rate, quarter before", num(complete[-2]["renewal_rate_pct"]), "%",
    "us_service_renewals_quarterly.csv", complete[-2]["quarter"], G)
add("ren.best_recent", "Highest quarterly renewal rate below 100% since 2024-Q4",
    max(num(r["renewal_rate_pct"]) for r in complete if num(r["renewal_rate_pct"]) < 100), "%",
    "us_service_renewals_quarterly.csv", group=G)
q3 = [r for r in rq if r["quarter"] == "2026-Q3"][0]
add("ren.discount_lapse_rate", "Share of contracts that asked for a discount and lapsed (2026-Q3)",
    int(q3["lapsed_after_discount_request"]) / int(q3["contracts_due"]), "ratio",
    "us_service_renewals_quarterly.csv", "%s of %s." % (q3["lapsed_after_discount_request"], q3["contracts_due"]), G)
pre = [r for r in complete if r["quarter"] <= "2026-Q2"]
add("ren.pre_tariff_lapse_rate", "Lapse rate before the discount requests started (2024-Q4 to 2026-Q2)",
    sum(int(r["lapsed"]) for r in pre) / sum(int(r["contracts_due"]) for r in pre), "ratio",
    "us_service_renewals_quarterly.csv", "%d lapsed of %d due." % (
        sum(int(r["lapsed"]) for r in pre), sum(int(r["contracts_due"]) for r in pre)), G)
q4 = [r for r in rq if r["quarter"] == "2026-Q4"][0]
q4_rows = [r for r in ren if r["quarter"] == "2026-Q4"]
neg = [r for r in q4_rows if r["outcome"] == "in negotiation"]
add("ren.q4_status", "2026-Q4 renewals so far (in progress)", "%s of %s renewed, %s lapsed, %s open" % (
    q4["renewed_at_list_price"], q4["contracts_due"], q4["lapsed"], q4["open_or_not_yet_due"]), "",
    "us_service_renewals_quarterly.csv",
    "In negotiation: %s. If every open contract renews: %.0f%%; decided so far: %.0f%%." % (
        "; ".join(r["customer_name"] for r in neg),
        (int(q4["renewed_at_list_price"]) + int(q4["open_or_not_yet_due"])) / int(q4["contracts_due"]) * 100,
        int(q4["renewed_at_list_price"]) / (int(q4["renewed_at_list_price"]) + int(q4["lapsed"])) * 100), G)
add("ren.q4_open", "2026-Q4 contracts still open or not yet due", int(q4["open_or_not_yet_due"]), "contracts",
    "us_service_renewals_quarterly.csv", group=G)
lapsed_q3 = [r["customer_name"] for r in ren if r["quarter"] == "2026-Q3" and r["outcome"] == "lapsed"]
add("ren.q3_lapsed_names", "Contracts that lapsed in 2026-Q3", "; ".join(lapsed_q3), "",
    "us_service_contract_renewals.csv", group=G)

# renewal windows for the three game turns
pp_ids = {o["customer_id"] for o in pp}


def window(rows, label, idx):
    ids = [r["customer_id"] for r in rows]
    add("ren.window%d_due" % idx, "Contracts due in " + label, len(rows), "contracts",
        "us_service_contract_renewals.csv", group=G)
    add("ren.window%d_value" % idx, "Annual value due in " + label, sum(num(r["annual_value_eur"]) for r in rows),
        "EUR", "us_service_contract_renewals.csv", group=G)
    add("ren.window%d_pp" % idx, "Price-protection customers renewing in " + label,
        ",".join(i for i in ids if i in pp_ids), "customer ids", "us_service_contract_renewals.csv", group=G)
    add("ren.window%d_negotiating" % idx, "Contracts already in discount negotiation in " + label,
        ",".join(r["customer_id"] for r in rows if r["outcome"] == "in negotiation"), "customer ids",
        "us_service_contract_renewals.csv", group=G)


open_q4 = [r for r in q4_rows if r["outcome"] in ("not yet due", "in negotiation")]
renewed = lambda q: [r for r in ren if r["quarter"] == q and r["outcome"] == "renewed at list price"]
window(open_q4 + renewed("2026-Q1"), "Dec 2026 - Mar 2027 (open 2026-Q4 contracts + Q1 anniversaries)", 1)
window(renewed("2026-Q2"), "Q2 2027 (Q2 anniversaries)", 2)
window(renewed("2026-Q3"), "Q3 2027 (Q3 anniversaries)", 3)

# ---------------------------------------------------------------- tariff indicators
G = "Tariff indicators"
duty = read("us_duty_rate_eu_dosing_pumps_monthly.csv")
add("duty.latest", "Effective US duty rate on EU dosing pumps (latest month)", num(duty[-1]["effective_duty_rate_pct"]),
    "%", "us_duty_rate_eu_dosing_pumps_monthly.csv", duty[-1]["month"], G)
add("duty.threshold", "Proposal revisit threshold: duty rate below", first_number(instruments["us-duty-rate"]["revisit_when"]),
    "%", "instruments.csv", group=G)
ts = read("tariff_schedule.csv")
sep = [r for r in ts if r["country"] == "United States" and r["product_group"].startswith("Process equipment")]
add("tariff.sep_current", "US tariff on EU separators (process equipment) from 2026-11-01",
    num(sep[-1]["tariff_pct"]), "%", "tariff_schedule.csv", sep[-1]["note"], G)
add("tariff.sep_previous", "US tariff on EU separators Aug-Oct 2026", num(sep[-2]["tariff_pct"]), "%",
    "tariff_schedule.csv", sep[-2]["note"], G)
add("tariff.hold_threshold", "Hold-prices tripwire: tariff reaches",
    first_number(instruments["tariff-rate"]["revisit_when"]), "%", "instruments.csv", group=G)
sea_t = [num(r["tariff_pct"]) for r in ts if r["country"] != "United States"]
add("tariff.sea_range", "Tariff on EU-made pumps in Southeast Asian markets", "%g-%g" % (min(sea_t), max(sea_t)), "%",
    "tariff_schedule.csv", group=G)
prob = read("us_tariffs_end_probability_daily.csv")
add("prob.latest", "Probability US tariffs on EU goods end within 12 months (latest)", num(prob[-1]["probability_pct"]),
    "%", "us_tariffs_end_probability_daily.csv", prob[-1]["date"], G)
add("prob.threshold", "Proposal revisit threshold: probability above",
    first_number(instruments["tariffs-end-probability"]["revisit_when"]), "%", "instruments.csv", group=G)
p26 = [r for r in prob if r["date"] >= "2026-01-01"]
add("prob.max_2026", "Highest tariff-end probability in 2026", max(num(r["probability_pct"]) for r in p26), "%",
    "us_tariffs_end_probability_daily.csv", group=G)
add("prob.open", "Tariff-end probability when the market opened", num(prob[0]["probability_pct"]), "%",
    "us_tariffs_end_probability_daily.csv", prob[0]["date"], G)
lop = read("us_lost_deals_price_share_monthly.csv")
closed = [r for r in lop if r["period_status"] == "closed"]
add("lop.t12_latest", "Lost US deals with price as reason, trailing 12 months (to latest closed month)",
    num(closed[-1]["trailing_12m_price_share_pct"]), "%", "us_lost_deals_price_share_monthly.csv",
    "12 months to %s." % closed[-1]["month"], G)
add("lop.month_latest", "Lost on price, latest closed month alone", num(closed[-1]["price_share_pct"]), "%",
    "us_lost_deals_price_share_monthly.csv",
    "%s is a one-month dip: the 12 months to %s are %s%%, and %s month-to-date is %s%%." % (
        closed[-1]["month"], closed[-1]["month"], closed[-1]["trailing_12m_price_share_pct"],
        lop[-1]["month"], lop[-1]["price_share_pct"]), G)
add("lop.threshold", "Proposal revisit threshold: lost-on-price share below",
    first_number(instruments["lost-on-price"]["revisit_when"]), "%", "instruments.csv", group=G)
last12 = closed[-12:]
add("lop.monthly_lost_avg", "Average lost US deals a month (last 12 closed months)",
    sum(int(r["lost_deals"]) for r in last12) / 12, "deals", "us_lost_deals_price_share_monthly.csv", group=G)
facts[-1]["series"] = [[r["month"], int(r["lost_deals"]), int(r["lost_on_price"])] for r in last12]
pre_t = [r for r in lop if r["month"] < "2025-05"]
add("lop.pre_tariff_share", "Lost-on-price share before the 2025 tariffs (Dec 2024 - Apr 2025)",
    sum(int(r["lost_on_price"]) for r in pre_t) / sum(int(r["lost_deals"]) for r in pre_t) * 100, "%",
    "us_lost_deals_price_share_monthly.csv", "%d of %d lost deals." % (
        sum(int(r["lost_on_price"]) for r in pre_t), sum(int(r["lost_deals"]) for r in pre_t)), G)
add("lop.months_below_35", "Months in the last 12 with price share below 35%",
    sum(1 for r in last12 if num(r["price_share_pct"]) < 35), "months", "us_lost_deals_price_share_monthly.csv",
    group=G)

# ---------------------------------------------------------------- markets
G = "Markets"
mk = read("dosing_pump_market_annual.csv")
mrow = {(r["year"], r["region"]): r for r in mk}
for key, reg in (("us", "United States"), ("sea", "Southeast Asia")):
    a, b, c = mrow[("2024", reg)], mrow[("2025", reg)], mrow[("2026E", reg)]
    add("mkt.%s_size" % key, "%s dosing-pump market 2026E" % reg, num(c["dosing_pump_market_eur_m"]), "EUR M",
        "dosing_pump_market_annual.csv", group=G)
    add("mkt.%s_growth_pct" % key, "%s market growth 2026E" % reg, num(c["market_growth_pct"]), "%",
        "dosing_pump_market_annual.csv", group=G)
    add("mkt.%s_abs_growth" % key, "%s market growth 2025->2026E in euros" % reg,
        num(c["dosing_pump_market_eur_m"]) - num(b["dosing_pump_market_eur_m"]), "EUR M",
        "dosing_pump_market_annual.csv", group=G)
    add("mkt.%s_share_trend" % key, "Vireon share of %s dosing pumps 2024 / 2025 / 2026E" % reg,
        "%s / %s / %s" % (a["vireon_share_pct"], b["vireon_share_pct"], c["vireon_share_pct"]), "%",
        "dosing_pump_market_annual.csv", group=G)
    add("mkt.%s_vireon_rev" % key, "Vireon dosing-pump revenue in %s 2026E" % reg,
        num(c["vireon_dosing_pump_net_revenue_eur_m"]), "EUR M", "dosing_pump_market_annual.csv", group=G)
us_abs = num(mrow[("2026E", "United States")]["dosing_pump_market_eur_m"]) - num(mrow[("2025", "United States")]["dosing_pump_market_eur_m"])
sea_abs = num(mrow[("2026E", "Southeast Asia")]["dosing_pump_market_eur_m"]) - num(mrow[("2025", "Southeast Asia")]["dosing_pump_market_eur_m"])
add("mkt.abs_growth_ratio", "US market adds this many times more euros a year than Southeast Asia",
    round(us_abs / sea_abs, 1), "x", "dosing_pump_market_annual.csv", "Faster % growth, smaller euro growth.", G)

# ---------------------------------------------------------------- revenue
G = "Revenue"
rm = read("revenue_margin_monthly.csv")
months12 = sorted({r["month"] for r in rm})[-12:]
rsum = lambda pred: sum(num(r["net_revenue_eur"]) for r in rm if r["month"] in months12 and pred(r))
grp = rsum(lambda r: True)
sea_rev = rsum(lambda r: r["market"] == "Southeast Asia")
us_rev = rsum(lambda r: r["market"] == "United States")
us_eq = rsum(lambda r: r["market"] == "United States" and r["product_line"] != "Lifecycle service")
add("rev.group_12m", "Group net revenue, last 12 months", grp / 1e6, "EUR M", "revenue_margin_monthly.csv",
    "%s to %s." % (months12[0], months12[-1]), G)
add("rev.sea_12m", "Southeast Asia net revenue, last 12 months", sea_rev / 1e6, "EUR M", "revenue_margin_monthly.csv",
    group=G)
add("rev.us_12m", "US net revenue, last 12 months", us_rev / 1e6, "EUR M", "revenue_margin_monthly.csv", group=G)
add("rev.us_equipment_12m", "US equipment net revenue, last 12 months", us_eq / 1e6, "EUR M",
    "revenue_margin_monthly.csv", group=G)
us_sep = rsum(lambda r: r["market"] == "United States" and r["product_line"] == "Separators")
add("rev.us_separators_12m", "US separator net revenue, last 12 months", us_sep / 1e6, "EUR M",
    "revenue_margin_monthly.csv", "One point of US separator margin is worth about 1%% of this a year (%s to %s)." % (months12[0], months12[-1]), G)
add("rev.us_share_pct", "US share of group revenue, last 12 months", us_rev / grp * 100, "%",
    "revenue_margin_monthly.csv", "The executive LTI needs the Americas at 25% of group revenue by end of 2028.", G)

# ---------------------------------------------------------------- Harbor Ridge
G = "Harbor Ridge"


def qvol(year, q):
    ms = ["%d-%02d" % (year, m) for m in range(3 * q - 2, 3 * q + 1)]
    return sum(num(r["volume_at_constant_prices_eur"]) for r in hr if r["month"] in ms)


q2_25 = [r for r in hr if r["month"] in ("2025-04", "2025-05", "2025-06")]
q2_growth = sum(num(r["volume_at_constant_prices_eur"]) - num(r["prior_year_volume_at_constant_prices_eur"]) for r in q2_25)
rebate_pct = first_number([r for r in read("incentive_plan_2027.csv") if r["component"] == "Distributor rebate"][0]["terms"])
add("hr.rebate_pct", "Harbor Ridge growth rebate", rebate_pct, "% of YoY volume growth", "incentive_plan_2027.csv",
    "Paid from the international growth budget. Check against harbor_ridge_monthly.csv: 2025-Q2 growth of EUR "
    "{:,.0f} x {:g}% = EUR {:,.0f}; recorded EUR {:,.0f}.".format(
        q2_growth, rebate_pct, q2_growth * rebate_pct / 100, num(q2_25[-1]["quarterly_growth_rebate_eur"])), G)
for q in (1, 2, 3):
    add("hr.vol_2026q%d" % q, "Harbor Ridge US volume at constant prices, 2026-Q%d" % q, qvol(2026, q), "EUR",
        "harbor_ridge_monthly.csv", "Base for the 2027 rebate: the rebate pays on growth above this.", G)
qe = [r for r in hr if r["quarter_volume_growth_yoy_pct"]]
add("hr.latest_q_growth", "Harbor Ridge quarterly US volume growth, latest quarter",
    num(qe[-1]["quarter_volume_growth_yoy_pct"]), "%", "harbor_ridge_monthly.csv", qe[-1]["month"], G)
add("hr.rebates_paid", "Growth rebates paid to Harbor Ridge since Dec 2024",
    sum(num(r["quarterly_growth_rebate_eur"]) for r in qe), "EUR", "harbor_ridge_monthly.csv",
    "Mostly zero because US volume has been falling.", G)

# ---------------------------------------------------------------- incentive plan
G = "Incentive plan 2027"
slug = {"Sales leadership bonus": "sales_bonus", "US entry bonus": "us_entry_bonus",
        "New-market accelerator": "accelerator", "Southeast Asia quotas": "sea_quotas",
        "Southeast Asia new hires": "sea_new_hires", "Executive long-term incentive": "lti",
        "Distributor rebate": "hr_rebate", "Review": "review"}
for r in read("incentive_plan_2027.csv"):
    add("inc." + slug[r["component"]], r["component"] + " (" + r["who"] + ")", r["terms"], "",
        "incentive_plan_2027.csv", group=G)
add("inc.sales_bonus_us_weight", "Sales director bonus weight on US bookings", 60, "%", "incentive_plan_2027.csv",
    "From 'Annual bonus weighted 60% on US bookings growth'.", G)
add("inc.accelerator_x", "New-market accelerator (North America only)", 1.5, "x", "incentive_plan_2027.csv", group=G)
add("inc.sea_no_commission_months", "Months without commission for new Southeast Asia hires", 6, "months",
    "incentive_plan_2027.csv", group=G)
add("inc.lti_americas_target", "Executive LTI vests when the Americas reach", 25, "% of group revenue",
    "incentive_plan_2027.csv", "By end of 2028; Southeast Asia revenue does not count.", G)

# ---------------------------------------------------------------- pipeline / competitors
G = "Pipeline and competitors"
deals = read("us_pipeline_deals.csv")
lost = [x for x in deals if x["outcome"] == "lost"]
recent = [x for x in deals if x["closed_on"] >= "2025-11-24"]
won12 = sum(1 for x in recent if x["outcome"] == "won")
add("pipe.win_rate_12m", "US win rate, last 12 months (won / closed deals)", round(100.0 * won12 / len(recent), 1), "%",
    "us_pipeline_deals.csv", "%d of %d closed deals since 2025-11-24." % (won12, len(recent)), G)
add("pipe.closed_12m", "US closed deals, last 12 months", len(recent), "deals", "us_pipeline_deals.csv",
    "Won and lost since 2025-11-24.", G)
add("pipe.avg_deal_12m", "Average US deal (list value), last 12 months", sum(num(x["value_eur_list"]) for x in recent) / len(recent),
    "EUR", "us_pipeline_deals.csv", "One win-rate point = 1% of the closed deals at this average value.", G)


def half(s):
    return "%sH%d" % (s[:4], 1 if int(s[5:7]) <= 6 else 2)


byh = defaultdict(Counter)
for x in lost:
    byh[half(x["closed_on"])][x["loss_reason"]] += 1
    byh[half(x["closed_on"])]["_n"] += 1
for h in ("2025H1", "2025H2", "2026H1", "2026H2"):
    c = byh[h]
    add("pipe.%s" % h.lower(), "US lost deals %s: price / lead time / total" % h,
        "%d / %d / %d" % (c["Price"], c["Lead time"], c["_n"]), "deals", "us_pipeline_deals.csv",
        "2026H2 runs to 2026-11-21." if h == "2026H2" else "", G)
add("pipe.leadtime_2026h1", "US deals lost on lead time, 2026H1", byh["2026H1"]["Lead time"], "deals",
    "us_pipeline_deals.csv", group=G)
add("pipe.leadtime_2025h1", "US deals lost on lead time, 2025H1", byh["2025H1"]["Lead time"], "deals",
    "us_pipeline_deals.csv", group=G)
tall_date = "2026-05-14"
lt_after = [x for x in lost if x["loss_reason"] == "Lead time" and x["closed_on"] >= tall_date]
add("pipe.leadtime_since_tallgrass", "US deals lost on lead time since Tallgrass's 8-week offer", len(lt_after), "deals",
    "us_pipeline_deals.csv + events_log.csv", "Since %s; %d of them to Tallgrass Pump Works." % (
        tall_date, sum(1 for x in lt_after if x["competitor"] == "Tallgrass Pump Works")), G)
comp = Counter(x["competitor"] for x in lost if x["competitor"])
add("pipe.top_competitors", "US competitors in lost deals (Dec 2024 - Nov 2026)",
    "; ".join("%s %d" % kv for kv in comp.most_common(3)), "deals", "us_pipeline_deals.csv", group=G)
add("pipe.tallgrass_losses", "US deals lost to Tallgrass Pump Works", comp["Tallgrass Pump Works"], "deals",
    "us_pipeline_deals.csv", group=G)
add("pipe.keelson_losses", "US deals lost to Keelson Metering", comp["Keelson Metering"], "deals",
    "us_pipeline_deals.csv", group=G)
ev = read("events_log.csv")
for key, needle in (("evt.tallgrass_8wk", "Tallgrass Pump Works opens"), ("evt.sea_competitor", "regional pump maker"),
                    ("evt.local_price_rise", "raise list prices about 2%"), ("evt.pp_request", "price protection"),
                    ("evt.fitters_resign", "fitters resign"), ("evt.hiring_freeze", "US hiring freeze")):
    e = [x for x in ev if needle in x["event"]][0]
    add(key, e["event"], e["date"], "date", "events_log.csv", e["category"] + ", " + (e["market"] or "-"), G)
pp_ = read("price_position_monthly.csv")
usd = [r for r in pp_ if r["month"] == pp_[-1]["month"] and r["market"] == "United States" and r["product_line"] == "Dosing pumps"][0]
add("price.us_vs_local", "US dosing-pump price vs local competitors (100 = par)", num(usd["price_vs_local_competitors"]),
    "index", "price_position_monthly.csv", usd["month"], G)
sead = [r for r in pp_ if r["month"] == pp_[-1]["month"] and r["market"] == "Southeast Asia" and r["product_line"] == "Dosing pumps"][0]
add("price.sea_vs_local", "Southeast Asia dosing-pump price vs local competitors (100 = par)",
    num(sead["price_vs_local_competitors"]), "index", "price_position_monthly.csv", sead["month"], G)

# ---------------------------------------------------------------- headcount
G = "Headcount"
hc = read("headcount_monthly.csv")
sg = [r for r in hc if r["site"] == "Singapore"]
add("hc.singapore_latest", "Singapore team headcount (end Nov 2026, planned)", int(sg[-1]["headcount_end_of_month"]),
    "people", "headcount_monthly.csv", group=G)
add("hc.singapore_low", "Singapore team low point since Dec 2024", min(int(r["headcount_end_of_month"]) for r in sg),
    "people", "headcount_monthly.csv", group=G)
add("hc.singapore_hires_2026", "Singapore hires in 2026", sum(int(r["hires"]) for r in sg if r["month"].startswith("2026")),
    "people", "headcount_monthly.csv", group=G)
bn = [r for r in hc if r["site"] == "Brno"]
add("hc.brno_latest", "Brno headcount (end Nov 2026, planned)", int(bn[-1]["headcount_end_of_month"]), "people",
    "headcount_monthly.csv", bn[-1]["note"], G)
add("hc.brno_sep_fitters", "Brno separator fitters (current-week plan)", int(plan[-1]["separator_fitters_total"]),
    "fitters", "brno_assembly_hours_weekly.csv", "Down from %s." % brno[0]["separator_fitters_total"], G)

tp = [r for r in hc if r["site"] == "Tampere"]
add("hc.tampere_latest", "Tampere headcount (HQ, engineering and final assembly; end Nov 2026, planned)", int(tp[-1]["headcount_end_of_month"]),
    "people", "headcount_monthly.csv", "Final assembly of pumps; the only other plant besides Brno.", G)
usf = [r for r in hc if r["site"].startswith("US field service")]
add("hc.us_service_latest", "US field service engineers (end Nov 2026, planned)", int(usf[-1]["headcount_end_of_month"]),
    "people", "headcount_monthly.csv", "US hiring freeze since 2025-10-01; %d at the start of 2026." % int([r for r in usf if r["month"] == "2026-01"][0]["headcount_end_of_month"]), G)

# ---------------------------------------------------------------- write
os.makedirs(OUT_DIR, exist_ok=True)
with open(OUT, "w", encoding="utf-8") as f:
    json.dump({"generated_from": "vireon-data/*.csv", "case_date": CASE_TODAY.isoformat(), "facts": facts}, f,
              indent=1, ensure_ascii=False)

F = {x["id"]: x["value"] for x in facts}
eur = lambda v: "EUR {:,.0f}".format(v)
print("Wrote %d facts to %s\n" % (len(facts), os.path.relpath(OUT)))
print("TRIPWIRE AUDIT (computed from raw data, case date %s)" % CASE_TODAY)
print("  Brno:      latest actual week %s = %s h/week vs %s threshold -> %d weeks below; plan week %s h."
      % (F["brno.latest_actual_week"], F["brno.latest_actual_hours"], F["brno.threshold"], F["brno.weeks_below"],
         F["brno.plan_hours"]))
print("             Decision record still says: %s" % F["brno.record_status"])
print("             Order book needs %d h over %.1f weeks = %d h/week (upper bound); gap %d h/week."
      % (F["brno.hours_needed_total"], F["brno.weeks_to_last_ship"], F["brno.required_per_week"], F["brno.gap_per_week"]))
print("  Renewals:  latest complete quarter %.1f%% vs %g%%; 2026-Q4: %s" % (F["ren.latest_rate"], F["ren.threshold"], F["ren.q4_status"]))
print("  Duty rate: %.1f%% (revisit below %g%%)   Tariff-end probability: %g%% (revisit above %g%%)"
      % (F["duty.latest"], F["duty.threshold"], F["prob.latest"], F["prob.threshold"]))
print("  Lost on price: trailing 12m %.1f%% (revisit below %g%%); October alone %.0f%% is a one-month dip."
      % (F["lop.t12_latest"], F["lop.threshold"], F["lop.month_latest"]))
print("\nUS SEPARATOR ORDERS: %d orders, %s list; margin %.1f%% at 5%% duty -> %.1f%% at 15%% (%.1f%% at 10%%)."
      % (F["orders.count"], eur(F["orders.total_list"]), F["orders.margin_5"], F["orders.margin_15"], F["orders.margin_10"]))
print("PRICE-PROTECTION CUSTOMERS (%s of order value, %s/yr of service):" % (eur(F["orders.pp_value"]), eur(F["pp.service_value_total"])))
for x in facts:
    if x["id"].startswith("pp.C"):
        print("  %-36s next renewal %s, service %s/yr" % (x["label"], x["value"], eur(x["service_value"])))
print("\nMARKETS 2026E: US %.0fM (+%.1fM/yr, share %s)  vs  SEA %.0fM (+%.1fM/yr, share %s) -> US adds %.1fx the euros"
      % (F["mkt.us_size"], F["mkt.us_abs_growth"], F["mkt.us_share_trend"], F["mkt.sea_size"], F["mkt.sea_abs_growth"],
         F["mkt.sea_share_trend"], F["mkt.abs_growth_ratio"]))
print("INCENTIVES: sales director %d%% on US bookings; %.1fx accelerator only North America; SEA new hires %d months "
      "without commission; LTI needs Americas at %d%% (now US %.1f%%); Harbor Ridge rebate paid from growth budget."
      % (F["inc.sales_bonus_us_weight"], F["inc.accelerator_x"], F["inc.sea_no_commission_months"],
         F["inc.lti_americas_target"], F["rev.us_share_pct"]))
print("PIPELINE: %s. Lead-time losses since Tallgrass's 8-week offer: %d." % (F["pipe.top_competitors"], F["pipe.leadtime_since_tallgrass"]))
print("HEADCOUNT: Singapore %d (low %d); Brno separator fitters %d. Unowned spearhead assumptions: %d."
      % (F["hc.singapore_latest"], F["hc.singapore_low"], F["hc.brno_sep_fitters"], F["asm.unowned_count"]))

# ---------------------------------------------------------------- Vireon as a generic game scenario
sys.path.insert(0, HERE)
import vireon_scenario  # noqa: E402

scenario, check = vireon_scenario.build(facts)
SCN_DIR = os.path.join(HERE, "scenarios")
os.makedirs(SCN_DIR, exist_ok=True)
with open(os.path.join(SCN_DIR, "vireon.json"), "w", encoding="utf-8") as f:
    json.dump(scenario, f, indent=1, ensure_ascii=False)
print("\nSCENARIO: wrote scenarios/vireon.json (%d meters, %d agents, %d decisions, %d options, %d agent rules, %d world rules, %d events, %d facts)."
      % (len(scenario["meters"]), len(scenario["agents"]), len(scenario["decisions"]), sum(len(d["options"]) for d in scenario["decisions"]),
         sum(len(a["rules"]) for a in scenario["agents"]), len(scenario["worldRules"]), len(scenario["events"]), len(scenario["facts"])))
print("  alignment by budget (original / rewritten): %s; orders slipping without / with Brno fix: %s; lost-on-price at end of Q3: %s%%"
      % (check["align"], check["slips"], check["lop_q3"]))
print("  Tallgrass 3%% cut costs %.2f margin pts; Harbor Ridge +2 pts commission costs %.2f; Brno fix adds %.1f h/week in its first quarter."
      % (-check["tall_cut"], -check["hr_demand"], check["fix_now"]))
