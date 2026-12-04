# Notes for customising (for the assistant)

- Keep calculations in `lib.py` with a test in `test_lib.py`; the notebook calls them and draws.
- Charts: matplotlib, one figure per cell, ending with `plt.show()` (the app turns these into charts too).
- Data files go in `datasets/`, read with paths relative to the notebook's folder.
- Runs are time-limited and capped at two cores: sample big data before charting it.
