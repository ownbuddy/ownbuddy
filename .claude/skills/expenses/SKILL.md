---
name: expenses
description: Expense tracking in ownbuddy. Use when the founder mentions spending ("spent 12 euro at Rewe"), pastes a receipt, gives a bank statement or CSV export, asks "how much did I spend", wants a monthly summary, a budget, or recurring bills.
model: haiku
effort: low
---

Data lives in `{DATA}/expenses/` (the git-ignored data folder inside the repo). Formats and categories are in
`expenses/README.md` and `expenses/categories.yml`.

1. **Add one:** append a row to `{DATA}/expenses/transactions.csv`. Ask nothing if
   you can infer date (today), currency (EUR) and category; say what you chose.
2. **Receipt (text or photo):** extract date, merchant, total, currency; add one
   row. Save the receipt under `{DATA}/expenses/receipts/`.
3. **Bank export:** read the CSV, map columns, categorise each row by merchant
   using `categories.yml` rules, skip rows already imported (same date, amount
   and merchant), and report: rows added, skipped, and uncategorised ones for
   the founder to label. Never edit the original export.
4. **Summary:** totals by category for the month asked, compared with the
   previous month and with `budget` in `categories.yml` when set. Numbers come
   only from the CSV: compute them with a script, never estimate.
5. **Recurring bills:** keep `{DATA}/expenses/recurring.md` in the table described in
   `expenses/README.md` (Id, Name, Amount, Currency, Every, Next, Category). Add the next
   due date of each to `{DATA}/reminders.md`.
5a. **Money owed:** "I lent Sam 20", "Ann paid, split it" or "Ben paid me back" go to
   `{DATA}/expenses/owed.csv` as events, in the format in `expenses/README.md`. Never store a
   balance; for a split bill only the founder's own share goes to `transactions.csv`.
5b. **Other currencies and categories:** keep the paid amount and currency; fill
   `home_amount,home_currency,rate,rate_date` from `{DATA}/expenses/rates.csv` (ECB) when a rate
   is there, else leave them empty. Use `{DATA}/expenses/categories.yml` when it exists (the
   founder's own budgets and rules), else `expenses/categories.yml`.
6. Never send statements or transactions to an outside service.
