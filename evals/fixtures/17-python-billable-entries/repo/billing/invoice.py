from collections.abc import Iterable

from billing.entries import billable_entries, total_minutes
from billing.models import Invoice, InvoiceLine, TimeEntry

MINIMUM_MINUTES = 60


def build_invoice(client: str, hourly_cents: int, entries: Iterable[TimeEntry]) -> Invoice | None:
    billable = billable_entries(entries)
    minutes = total_minutes(billable)
    if minutes == 0:
        return None

    billed_minutes = max(minutes, MINIMUM_MINUTES)
    amount_cents = billed_minutes * hourly_cents // 60
    return Invoice(
        client=client,
        amount_cents=amount_cents,
        lines=[InvoiceLine(entry.task, entry.minutes) for entry in billable],
    )
