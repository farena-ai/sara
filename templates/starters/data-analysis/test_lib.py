import os
import unittest

from lib import growth, read_rows, totals_by

HERE = os.path.dirname(os.path.abspath(__file__))


class LibTest(unittest.TestCase):
    def setUp(self):
        self.rows = read_rows(os.path.join(HERE, "datasets", "sales.csv"))

    def test_rows_have_numbers_and_revenue(self):
        self.assertEqual(len(self.rows), 12)
        self.assertEqual(self.rows[0]["revenue"], 540.0)

    def test_totals_by_month_keep_order(self):
        months = totals_by(self.rows, "month")
        self.assertEqual(list(months), ["2026-01", "2026-02", "2026-03", "2026-04"])
        self.assertEqual(months["2026-01"], 1260.0)

    def test_growth(self):
        self.assertEqual(growth({"a": 100, "b": 150, "c": 120}), [None, 50.0, -20.0])


if __name__ == "__main__":
    unittest.main()
