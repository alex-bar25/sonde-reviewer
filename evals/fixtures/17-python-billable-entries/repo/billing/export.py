import csv
from collections.abc import Iterable
from typing import TextIO

from billing.entries import billable_entries
from billing.models import TimeEntry


def export_entries(entries: Iterable[TimeEntry], output: TextIO) -> None:
    writer = csv.writer(output)
    writer.writerow(["task", "minutes"])
    for entry in billable_entries(entries):
        writer.writerow([entry.task, entry.minutes])
