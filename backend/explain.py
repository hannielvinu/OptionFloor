"""Plain-English explanation of a plan.

The engine makes every number. A language model, when a key is set, only words
the explanation, and a number guard rejects any reply that contains a figure the
engine did not produce. Without a key, or on any failure, a template is used.
"""
from __future__ import annotations

import json
import os
import re

import requests

from engine import Plan, facts, template_text, IST

_NUM = re.compile(r"\d[\d,]*(?:\.\d+)?")


def numbers(text: str) -> set:
    out = set()
    for x in _NUM.findall(text):
        try:
            out.add(round(float(x.replace(",", "")), 3))
        except ValueError:
            pass
    return out


def _alts(plan: Plan):
    r = plan.inputs.usd_inr
    return [{"strike_usd": round(a.strike), "expiry": a.expiry.astimezone(IST).strftime("%d %b"),
             "plan_btc": round(a.size_btc, 3), "worst_loss_inr": round(a.worst_loss * r),
             "floor_cost_inr": round(a.hedge_cost * r)} for a in plan.alternatives[:2]]


def explain(plan: Plan, timeout: float = 4.0):
    base = template_text(plan)
    key = os.getenv("GROQ_API_KEY", "").strip()
    if key.lower() in {"", "none", "null", "-"}:
        key = ""
    if not key:
        return {"text": base, "source": "rules"}
    f, alts = facts(plan), _alts(plan)
    prompt = ("You explain a trading safety decision to a first-time trader in India, in 3 or 4 short, warm sentences. "
              "Use ONLY numbers that appear in the data, written exactly as given. Never invent a number. "
              "How the engine chose: it keeps the largest trade size that fits the limit and the floor-cost cap, then the "
              "cheapest floor; the alternatives are smaller or cost more. "
              "Say why this choice beats the alternatives, and call the protection exactly what price_verdict says. "
              "floor_cost_inr is what the floor costs; floor_cost_cap_inr is the most it was allowed to cost. "
              "If history numbers are given, add one sentence on how often this trade would have broken the limit on Delta's history, with and without the floor. "
              "Write rupee amounts with the ₹ sign and Indian commas (₹4,703). Call the decision Full floor, Smart mix "
              "or Blocked, never the code. Plain text only: no markdown, no bold, no lists.\n"
              f"DATA: {json.dumps(f, ensure_ascii=False)}\nALTERNATIVES: {json.dumps(alts, ensure_ascii=False)}")
    try:
        r = requests.post("https://api.groq.com/openai/v1/chat/completions", timeout=timeout,
                          headers={"Authorization": f"Bearer {key}"},
                          json={"model": os.getenv("GROQ_MODEL", "openai/gpt-oss-120b"),
                                "temperature": 0.2, "max_tokens": 700, "reasoning_effort": "low",
                                "messages": [{"role": "user", "content": prompt}]})
        r.raise_for_status()
        text = r.json()["choices"][0]["message"]["content"].replace("**", "").replace("\u202f", " ").strip()
        if not text:
            raise ValueError("empty reply")
    except Exception:
        return {"text": base, "source": "rules"}
    allowed = numbers(json.dumps(f) + json.dumps(alts)) | {1.0, 2.0, 3.0}
    extra = numbers(text) - allowed
    if extra:
        return {"text": base, "source": "rules", "guard": "model reply used a number we did not compute"}
    return {"text": text, "source": "model"}
