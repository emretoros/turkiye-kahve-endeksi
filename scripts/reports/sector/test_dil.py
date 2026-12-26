import unittest

from dil import dedup


class FugaPairTest(unittest.TestCase):
    def setUp(self):
        self.tr = [28734, 9494, 74, 250, 1, 590, None, 1,
                   "Endonezya Hanya Satın Al — Taze Kavrulmuş Çekirdek Kahve"]
        self.en = [30109, 9732, 74, 250, 1, 590, None, 1,
                   "Buy Indonesia Hanya — Freshly Roasted Specialty Coffee"]

    def test_verified_titles_keep_one_turkish_product(self):
        for day, name in [("2026-12-25", "Chania"), ("2026-12-26", "Hanya")]:
            with self.subTest(day=day):
                row = self.en[:8] + [self.en[8].replace("Hanya", name)]
                self.assertEqual(dedup([self.tr, row], day), {(74, 9732): 9494})

    def test_name_or_package_mismatch_still_blocks_publication(self):
        for column, value in [(3, 500), (4, 2), (5, 591), (7, 0),
                              (8, self.en[8].replace("Indonesia", "Kenya"))]:
            with self.subTest(column=column):
                row = self.en.copy()
                row[column] = value
                with self.assertRaises(ValueError):
                    dedup([self.tr, row], "2026-12-26")

    def test_unpaired_product_is_kept_and_other_sellers_are_unaffected(self):
        self.assertEqual(dedup([self.en], "2026-12-26"), {})
        self.en[2] = self.tr[2] = 75
        self.assertEqual(dedup([self.tr, self.en], "2026-12-26"), {})


if __name__ == "__main__":
    unittest.main()
