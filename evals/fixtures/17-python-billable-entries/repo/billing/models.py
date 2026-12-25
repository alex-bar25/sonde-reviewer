from dataclasses import dataclass


@dataclass(frozen=True)
class TimeEntry:
    task: str
    minutes: int
    approved: bool


@dataclass(frozen=True)
class InvoiceLine:
    task: str
    minutes: int


@dataclass(frozen=True)
class Invoice:
    client: str
    amount_cents: int
    lines: list[InvoiceLine]
