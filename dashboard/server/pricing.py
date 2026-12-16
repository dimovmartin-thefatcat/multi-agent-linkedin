"""Estimated model cost from token usage.

USD per 1M tokens, Standard tier, from https://developers.openai.com/api/docs/pricing (checked 2026-12-16).
Add a row when the notebook switches to another model. These are the short-context rates: requests above
272,000 input tokens cost more, which is far beyond what these pipelines send.
"""

PRICES_CHECKED = "2026-12-16"

#                  input, cached input, cache write, output
PRICES = {
    "gpt-6.1-terra": (1.00, 0.05, 1.25, 5.00),
    "gpt-6.1-sol": (2.00, 0.10, 2.50, 10.00),
    "gpt-6-luna": (0.10, 0.01, 0.125, 0.50),
    "gpt-6-sol": (2.00, 0.20, 2.50, 10.00),
    "gpt-6-astra": (10.00, 1.00, 12.50, 50.00),
    "gpt-5.6-luna": (0.20, 0.02, 0.25, 1.20),
    "gpt-5.6-terra": (2.00, 0.20, 2.50, 12.00),
    "gpt-5.4-mini": (0.75, 0.075, 0.75, 4.50),  # no separate cache-write price
}


def token_counts(usage) -> dict:
    """The parts of an SDK Usage that matter for cost. `input` includes the cached and written tokens."""
    details = usage.input_tokens_details
    return {"input": usage.input_tokens, "output": usage.output_tokens,
            "cached": details.cached_tokens or 0, "written": getattr(details, "cache_write_tokens", 0) or 0}


def cost(model: str, tokens: dict) -> dict | None:
    """USD split into input and output, or None when the model's price isn't known."""
    if model not in PRICES:
        return None
    fresh_rate, cached_rate, write_rate, output_rate = PRICES[model]
    fresh = max(0, tokens["input"] - tokens["cached"] - tokens["written"])
    return {"input": (fresh * fresh_rate + tokens["cached"] * cached_rate + tokens["written"] * write_rate) / 1e6,
            "output": tokens["output"] * output_rate / 1e6}
