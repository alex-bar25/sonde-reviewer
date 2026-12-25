from collections.abc import Iterable, Iterator

from billing.models import TimeEntry


def billable_entries(entries: Iterable[TimeEntry]) -> Iterator[TimeEntry]:
    for entry in entries:
        if entry.approved and entry.minutes > 0:
            yield entry


def total_minutes(entries: Iterable[TimeEntry]) -> int:
    return sum(entry.minutes for entry in entries)
