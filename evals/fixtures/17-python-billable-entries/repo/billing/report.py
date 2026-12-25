from collections import Counter
from collections.abc import Iterable

from billing.entries import billable_entries
from billing.models import TimeEntry


def entries_per_task(entries: Iterable[TimeEntry]) -> Counter[str]:
    return Counter(entry.task for entry in billable_entries(entries))
